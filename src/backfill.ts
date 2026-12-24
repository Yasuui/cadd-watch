// Reconstructs days the daily collector missed. Read-only: JSON-RPC reads and public HTTP GETs.
//
//   node src/backfill.ts --gaps               every missing day between the first and last snapshot
//   node src/backfill.ts --date 2026-11-20    one day (it must sit inside a gap)
//   add --dry-run to print instead of writing
//
// Each missing day is read at the last block at or before its scheduled collection time
// (22:45 UTC, see .github/workflows/snapshot.yml) from archive state on every EVM chain, with
// the same two-RPC rule as the daily job. Solana supply is replayed from the mint's transaction
// history between the recorded snapshots on either side of the gap (src/backfill/solanaHistory.ts).
// Output goes to data/backfill/YYYY-MM-DD.json and is labelled as reconstructed.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reconstructedSchema, type Reconstructed } from './backfill/schema.ts';
import { evmMintBurnHistory, supplyAtBlock, type EvmSupplyHistory } from './backfill/evmHistory.ts';
import { replaySupply, slotAtOrBefore, supplyAtSlot, type SupplyHistory } from './backfill/solanaHistory.ts';
import { reconstructedChecks } from './backfill/validate.ts';
import { chains, type EvmChainConfig, type EvmChainId, ISSUER_CHAINS_SOURCE, POOLS, type SolanaChainConfig } from './config.ts';
import { addDays, fetchUsdCad } from './fx/boc.ts';
import { evmPoolBalances } from './metrics/liquidity.ts';
import { computePeg } from './metrics/peg.ts';
import { evmSupply } from './metrics/supply.ts';
import { EvmSession } from './rpc/evm.ts';
import type { PoolEntry, Snapshot, SupplyEntry } from './schema.ts';
import { listSnapshotDates, readSnapshot } from './store.ts';
import { formatUnits, sumDecimals } from './units.ts';
import { blockingFailures } from './validate.ts';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const snapshotsDir = join(repoRoot, 'data', 'snapshots');
const backfillDir = join(repoRoot, 'data', 'backfill');
export const TARGET_UTC = '22:45:00';

/**
 * Extra public RPCs tried for archive state and Solana history, after the daily collector's own
 * (which are pruned or history-limited for past days). Each is probed before use and only kept if
 * it serves the past block or slot range; hosts only are recorded. Override with a comma-separated
 * BACKFILL_<CHAIN>_RPC_URLS, e.g. a keyed archive endpoint stored as a repository secret.
 */
const ARCHIVE_RPCS: Record<string, string[]> = {
  ethereum: ['https://eth.drpc.org', 'https://eth.llamarpc.com', 'https://1rpc.io/eth'],
  base: ['https://base.drpc.org', 'https://base.llamarpc.com', 'https://1rpc.io/base'],
  tempo: ['https://tempo-mainnet.drpc.org'],
  arc: [],
  solana: ['https://solana.drpc.org'],
};
export function extraRpcs(chain: string): string[] {
  const env = process.env[`BACKFILL_${chain.toUpperCase()}_RPC_URLS`]?.split(',').map((u) => u.trim()).filter(Boolean) ?? [];
  return [...env, ...(ARCHIVE_RPCS[chain] ?? [])];
}

export function listBackfillDates(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((f) => /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f)?.[1]).filter((d): d is string => Boolean(d)).sort();
}

/** Contiguous runs of days with neither a snapshot nor a reconstruction, with the recorded days around them. */
export function findGaps(recorded: string[], reconstructed: string[]): { before: string; after: string; days: string[] }[] {
  const have = new Set([...recorded, ...reconstructed]);
  const gaps: { before: string; after: string; days: string[] }[] = [];
  for (let i = 0; i + 1 < recorded.length; i++) {
    const a = recorded[i] as string, b = recorded[i + 1] as string;
    const days: string[] = [];
    for (let d = addDays(a, 1); d < b; d = addDays(d, 1)) if (!have.has(d)) days.push(d);
    if (days.length) gaps.push({ before: a, after: b, days });
  }
  return gaps;
}

function collectorInfo(): Reconstructed['collector'] {
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { version: string };
  let gitSha = process.env.GITHUB_SHA ?? '';
  try {
    if (!gitSha) gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'src', 'package.json', 'pnpm-lock.yaml'], { cwd: repoRoot, encoding: 'utf8' }).trim();
    if (dirty) gitSha += '-dirty';
  } catch {
    gitSha ||= 'unknown';
  }
  return { name: 'cadd-watch', version: pkg.version, gitSha, node: process.version };
}

function solanaPoint(s: Snapshot): { slot: number; raw: bigint; blockTime: number; crossChecked: boolean } {
  const e = s.supply.chains.find((c) => c.chain === 'solana');
  if (!e || e.anchor.kind !== 'solana-slot') throw new Error(`${s.date}: no Solana slot anchor`);
  return { slot: e.anchor.slot, raw: BigInt(e.raw), blockTime: Math.floor(Date.parse(e.anchor.blockTime) / 1000), crossChecked: e.crossChecked };
}

async function solanaEntry(sol: SolanaChainConfig, h: SupplyHistory, targetUnix: number, before: Snapshot, after: Snapshot): Promise<SupplyEntry> {
  const primary = sol.rpcs[0] as string;
  const a = solanaPoint(before), b = solanaPoint(after);
  const at = await slotAtOrBefore(primary, targetUnix, { slot: a.slot, blockTime: a.blockTime }, { slot: b.slot, blockTime: b.blockTime });
  // Cross-check basis: a second RPC returned the same transaction set, or, when none serves that
  // much history, the supply never changed and both bracketing values were two-RPC confirmed on the day.
  const bracketConfirmed = h.events.length === 0 && a.raw === b.raw && a.crossChecked && b.crossChecked;
  const crossCheckBasis = h.signatureSetCrossChecked ? 'second-rpc-transaction-set' : bracketConfirmed ? 'unchanged-between-two-rpc-confirmed-snapshots' : 'none';
  const raw = supplyAtSlot(h, at.slot);
  const prev = before.supply.chains.find((c) => c.chain === 'solana');
  return {
    chain: 'solana',
    chainName: sol.name,
    token: sol.mint,
    decimals: sol.decimals,
    raw: raw.toString(),
    value: formatUnits(raw, sol.decimals),
    anchor: { kind: 'solana-slot', slot: at.slot, blockTime: new Date(at.blockTime * 1000).toISOString() },
    sources: h.sources,
    crossChecked: crossCheckBasis !== 'none',
    method:
      `Replayed from history: the supply recorded at slot ${h.fromSlot} plus the net token-balance change of every successful transaction ` +
      `referencing the mint up to slot ${at.slot}. The replay over [${h.fromSlot}, ${h.toSlot}] (${h.transactionsChecked} transactions, ` +
      `${h.events.length} that changed supply) reproduces the later recorded supply exactly. Cross-checked means a second RPC returned the same transaction set, or, when no second RPC serves that history, ` +
      `that the supply did not change and equals the values two RPCs agreed on in the snapshots of ${before.date} and ${after.date} (see extra.crossCheckBasis).`,
    extra: {
      provenFromSlot: h.fromSlot,
      provenToSlot: h.toSlot,
      transactionsChecked: h.transactionsChecked,
      crossCheckBasis,
      supplyChangingTransactions: h.events.length,
      interestRateBps: (prev?.extra?.interestRateBps as number | null | undefined) ?? null,
      transferFeeBps: (prev?.extra?.transferFeeBps as number | null | undefined) ?? null,
    },
  };
}

/** Per gap: the mint/burn history of each EVM chain, fetched once and only for a chain that needs it. */
export type EvmHistoryCache = Map<EvmChainId, Promise<{ history: EvmSupplyHistory | null; notes: string[] }>>;

function evmPoint(s: Snapshot, chain: EvmChainId): { block: bigint; raw: bigint; crossChecked: boolean } {
  const e = s.supply.chains.find((c) => c.chain === chain);
  if (!e || e.anchor.kind !== 'evm-block') throw new Error(`${s.date}: no ${chain} block anchor`);
  return { block: BigInt(e.anchor.number), raw: BigInt(e.raw), crossChecked: e.crossChecked };
}

/**
 * When only one RPC served the archive eth_call for a chain, confirm the value another way: the
 * earlier recorded supply (two-RPC confirmed) plus the net mints and burns up to this block, from
 * logs read on a different RPC, must equal it. See src/backfill/evmHistory.ts.
 */
async function confirmByMintBurnLogs(
  c: EvmChainConfig,
  e: SupplyEntry,
  before: Snapshot,
  after: Snapshot,
  cache: EvmHistoryCache,
  notes: string[],
): Promise<SupplyEntry> {
  if (e.anchor.kind !== 'evm-block') return e;
  const a = evmPoint(before, c.id), b = evmPoint(after, c.id);
  if (!a.crossChecked) {
    notes.push(`${c.name}: mint/burn log check not possible: the ${before.date} snapshot value was not confirmed by two RPCs`);
    return e;
  }
  const answered = e.sources.filter((s) => s.ok).map((s) => s.rpcHost);
  let found = cache.get(c.id);
  if (!found) {
    found = evmMintBurnHistory(c, a, b, [...new Set([...c.rpcs, ...extraRpcs(c.id)])], answered);
    cache.set(c.id, found);
  }
  const { history, notes: historyNotes } = await found;
  for (const n of historyNotes) if (!notes.includes(n)) notes.push(n);
  if (!history || answered.includes(history.logsRpcHost)) return e;
  const block = BigInt(e.anchor.number);
  const replayed = supplyAtBlock(history, block);
  if (replayed !== BigInt(e.raw)) {
    throw new Error(`${c.name}: archive totalSupply ${e.raw} at block ${block} disagrees with mint/burn replay ${replayed} from ${history.logsRpcHost}`);
  }
  return {
    ...e,
    crossChecked: true,
    sources: [...e.sources, { rpcHost: history.logsRpcHost, ok: true }],
    method:
      `${e.method} Only one RPC served archive state, so the value is confirmed by a second RPC another way: the ${before.date} supply ` +
      `(two-RPC confirmed) plus every mint and burn (ERC-20 Transfer from or to the zero address) up to this block, read with eth_getLogs ` +
      `from ${history.logsRpcHost}, equals it. That replay over blocks [${history.fromBlock}, ${history.toBlock}] reproduces the ${after.date} supply exactly.`,
    extra: {
      ...(e.extra ?? {}),
      crossCheckBasis: 'mint-burn-log-replay',
      provenFromBlock: history.fromBlock.toString(),
      provenToBlock: history.toBlock.toString(),
      supplyChangingLogs: history.events.length,
    },
  };
}

async function reconstructDay(
  date: string,
  gap: { before: string; after: string },
  before: Snapshot,
  after: Snapshot,
  history: SupplyHistory,
  previousTotal: { date: string; value: string } | null,
  evmHistories: EvmHistoryCache = new Map(),
): Promise<Reconstructed> {
  const targetTime = `${date}T${TARGET_UTC}.000Z`;
  const targetUnix = Math.floor(Date.parse(targetTime) / 1000);
  if (Date.now() - targetUnix * 1000 < 60 * 60 * 1000) throw new Error(`${date}: target time is not at least an hour in the past`);

  const cfg = chains();
  const evm = cfg.filter((c): c is EvmChainConfig => c.kind === 'evm');
  const sol = cfg.find((c): c is SolanaChainConfig => c.kind === 'solana');
  if (!sol) throw new Error('Solana config missing');
  const notes: string[] = [];

  const sessions = new Map<EvmChainId, EvmSession>();
  await Promise.all(evm.map(async (c) => sessions.set(c.id, await EvmSession.openAt(c, targetUnix, extraRpcs(c.id)))));
  for (const s of sessions.values()) notes.push(...s.notes);
  const session = (id: EvmChainId) => {
    const s = sessions.get(id);
    if (!s) throw new Error(`no session for ${id}`);
    return s;
  };

  const byChain = new Map<string, SupplyEntry>();
  await Promise.all(evm.map(async (c) => {
    const read = await evmSupply(session(c.id));
    let e: SupplyEntry = {
      ...read,
      method: `${read.method} Reconstructed from archive state: the block is the last one at or before ${targetTime}.`,
      extra: { ...(read.extra ?? {}), crossCheckBasis: read.crossChecked ? 'second-rpc-eth-call' : 'none' },
    };
    if (!e.crossChecked) e = await confirmByMintBurnLogs(c, e, before, after, evmHistories, notes);
    byChain.set(c.id, e);
  }));
  byChain.set('solana', await solanaEntry(sol, history, targetUnix, before, after));
  const supplyChains = cfg.map((c) => {
    const e = byChain.get(c.id);
    if (!e) throw new Error(`missing supply for ${c.id}`);
    return e;
  });

  const pools: PoolEntry[] = [];
  for (const p of POOLS) if (p.kind !== 'whirlpool') pools.push(await evmPoolBalances(session(p.chain), p));

  const fx = await fetchUsdCad(date);
  const peg = await computePeg(session('base'), session('ethereum'), fx);

  const draft = {
    schemaVersion: 1 as const,
    kind: 'reconstructed' as const,
    date,
    targetTime,
    reconstructedAt: new Date().toISOString(),
    collector: collectorInfo(),
    asset: { symbol: 'CADD' as const, peggedTo: 'CAD' as const, addressSource: ISSUER_CHAINS_SOURCE },
    reconstruction: {
      reason: 'The daily collector did not write this day: its supply-jump guard blocked every run while CADD moved quickly between chains, before cross-checked per-chain moves became warnings.',
      method:
        `EVM values are read at the last block at or before ${targetTime} (the scheduled collection time) from archive state, with the same block hash and identical results required from two RPCs. ` +
        `Solana supply is replayed from the mint's transaction history between the recorded snapshots of ${gap.before} and ${gap.after}. FX is the Bank of Canada observation for the day, as in a daily snapshot.`,
      bracket: { before: gap.before, after: gap.after },
      notCaptured: [
        'Solana Orca Whirlpool vault balances: Solana accounts cannot be read at a past slot.',
        'DefiLlama and DIA tracker figures: they publish current values, not what they reported on this day.',
        "Issuer daily reserve report: only the current report is published, so this day's copy cannot be retrieved.",
      ],
    },
    supply: {
      chains: supplyChains,
      total: {
        value: sumDecimals(supplyChains.map((c) => c.value)),
        chainsIncluded: supplyChains.map((c) => c.chain),
        method: 'Exact sum of the per-chain values. Gross supply, as in daily snapshots. Chains are read at their own last block before the target time.',
      },
    },
    liquidity: {
      pools,
      method: 'Tokens held by each verified EVM pool contract at the pinned block. The Solana pool is not included (see reconstruction.notCaptured).',
    },
    peg,
    notes,
  };
  const checks = reconstructedChecks(draft, previousTotal);
  return reconstructedSchema.parse({ ...draft, validation: { checks } });
}

export function serializeReconstructed(r: Reconstructed): string {
  return JSON.stringify(r, null, 2) + '\n';
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const only = args.includes('--date') ? args[args.indexOf('--date') + 1] : undefined;
  if (!args.includes('--gaps') && !only) {
    console.error('usage: node src/backfill.ts (--gaps | --date YYYY-MM-DD) [--dry-run]');
    return 2;
  }
  const recorded = listSnapshotDates(snapshotsDir);
  const gaps = findGaps(recorded, listBackfillDates(backfillDir))
    .map((g) => ({ ...g, days: only ? g.days.filter((d) => d === only) : g.days }))
    .filter((g) => g.days.length);
  if (!gaps.length) {
    console.log(only ? `${only} is not a missing day` : 'no missing days');
    return only ? 1 : 0;
  }
  const sol = chains().find((c): c is SolanaChainConfig => c.kind === 'solana');
  if (!sol) throw new Error('Solana config missing');

  let failed = 0;
  let written = 0;
  for (const gap of gaps) {
    const before = readSnapshot(snapshotsDir, gap.before);
    const after = readSnapshot(snapshotsDir, gap.after);
    console.log(`gap ${gap.days[0]}..${gap.days[gap.days.length - 1]} (${gap.days.length} days) between ${gap.before} and ${gap.after}`);
    let history: SupplyHistory;
    try {
      history = await replaySupply(sol, solanaPoint(before), solanaPoint(after), extraRpcs('solana'));
      console.log(`  Solana replay: ${history.transactionsChecked} transactions, ${history.events.length} changed supply, reconciles; second RPC ${history.signatureSetCrossChecked ? 'agrees' : 'not confirmed'} (${history.sources.map((s) => `${s.rpcHost}:${s.ok ? 'ok' : s.error}`).join(', ')})`);
    } catch (err) {
      console.error(`  FAIL Solana replay: ${(err as Error).message}`);
      failed += gap.days.length;
      continue;
    }
    let previousTotal: { date: string; value: string } | null = { date: before.date, value: before.supply.total.value };
    const evmHistories: EvmHistoryCache = new Map();
    const printed = new Set<string>();
    for (const date of gap.days) {
      try {
        const r = await reconstructDay(date, gap, before, after, history, previousTotal, evmHistories);
        for (const c of r.validation.checks) if (!c.passed) console.error(`  ${date} ${c.blocking ? 'FAIL' : 'WARN'} ${c.name}: ${c.detail}`);
        if (blockingFailures(r.validation.checks).length) {
          failed++;
          // Why each RPC was dropped or not used (hosts only), once per gap, so a failed run says what to fix.
          for (const n of r.notes) if (!printed.has(n)) { printed.add(n); console.error(`  note: ${n}`); }
          console.error(`  ${date}: not written`);
          continue;
        }
        previousTotal = { date, value: r.supply.total.value };
        if (dryRun) {
          process.stdout.write(serializeReconstructed(r));
        } else {
          mkdirSync(backfillDir, { recursive: true });
          writeFileSync(join(backfillDir, `${date}.json`), serializeReconstructed(r), { flag: 'wx' });
        }
        written++;
        console.log(`  ${date}: total ${r.supply.total.value} CADD ${dryRun ? '(dry run)' : 'written'}`);
      } catch (err) {
        failed++;
        console.error(`  ${date}: FAIL ${(err as Error).message}`);
      }
    }
  }
  console.log(`\n${written} day(s) reconstructed, ${failed} failed`);
  return failed ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`backfill failed: ${(err as Error).stack ?? err}`);
      process.exit(1);
    },
  );
}
