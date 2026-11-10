// Daily CADD snapshot collector. Read-only: JSON-RPC reads and public HTTP GETs only.
// Usage: node src/collect.ts [--dry-run] [--no-archive]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chains, type EvmChainConfig, type EvmChainId, ISSUER_CHAINS_SOURCE, POOLS, type SolanaChainConfig } from './config.ts';
import { fetchUsdCad } from './fx/boc.ts';
import { captureDailyReserveReport } from './issuer/reserveReport.ts';
import { evmPoolBalances, whirlpoolBalances } from './metrics/liquidity.ts';
import { computePeg } from './metrics/peg.ts';
import { evmSupply, solanaSupply } from './metrics/supply.ts';
import { EvmSession } from './rpc/evm.ts';
import { type PoolEntry, SCHEMA_VERSION, type Snapshot, snapshotSchema, type SupplyEntry } from './schema.ts';
import { previousSnapshot, serialize, snapshotPath, writeSnapshotExclusive } from './store.ts';
import { captureTrackers } from './trackers/trackers.ts';
import { sumDecimals } from './units.ts';
import { blockingFailures, type Draft, runChecks } from './validate.ts';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const snapshotsDir = join(repoRoot, 'data', 'snapshots');

function collectorInfo(dryRun: boolean): Snapshot['collector'] {
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { version: string };
  let gitSha = process.env.GITHUB_SHA ?? '';
  let dirty = false;
  try {
    if (!gitSha) gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
    dirty = execFileSync('git', ['status', '--porcelain', '--', 'src', 'package.json', 'pnpm-lock.yaml'], { cwd: repoRoot, encoding: 'utf8' }).trim() !== '';
  } catch {
    gitSha ||= 'unknown';
  }
  if (dirty && !dryRun) throw new Error('collector source has uncommitted changes; commit first so the snapshot names the exact code that produced it');
  return { name: 'cadd-watch', version: pkg.version, gitSha: dirty ? `${gitSha}-dirty` : gitSha, node: process.version };
}

async function main(): Promise<number> {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const archive = !dryRun && !args.has('--no-archive');
  const collectedAt = new Date().toISOString();
  const date = collectedAt.slice(0, 10);

  if (!dryRun && existsSync(snapshotPath(snapshotsDir, date))) {
    console.log(`snapshot for ${date} already exists; nothing to do (snapshots are immutable)`);
    return 0;
  }
  const collector = collectorInfo(dryRun);
  const notes: string[] = [];
  const cfg = chains();
  const evm = cfg.filter((c): c is EvmChainConfig => c.kind === 'evm');
  const sol = cfg.find((c): c is SolanaChainConfig => c.kind === 'solana');
  if (!sol) throw new Error('Solana config missing');

  const sessions = new Map<EvmChainId, EvmSession>();
  await Promise.all(evm.map(async (c) => sessions.set(c.id, await EvmSession.open(c))));
  for (const s of sessions.values()) notes.push(...s.notes);
  const session = (id: EvmChainId) => {
    const s = sessions.get(id);
    if (!s) throw new Error(`no session for ${id}`);
    return s;
  };

  const supplyByChain = new Map<string, SupplyEntry>();
  await Promise.all(evm.map(async (c) => supplyByChain.set(c.id, await evmSupply(session(c.id)))));
  const solRes = await solanaSupply(sol);
  supplyByChain.set('solana', solRes.entry);
  notes.push(...solRes.notes);
  const supplyChains = cfg.map((c) => {
    const e = supplyByChain.get(c.id);
    if (!e) throw new Error(`missing supply for ${c.id}`);
    return e;
  });

  const pools: PoolEntry[] = [];
  for (const p of POOLS) {
    if (p.kind === 'whirlpool') {
      const r = await whirlpoolBalances(sol, p);
      pools.push(r.entry);
      notes.push(...r.notes);
    } else {
      pools.push(await evmPoolBalances(session(p.chain), p));
    }
  }

  const fx = await fetchUsdCad(date);
  const peg = await computePeg(session('base'), session('ethereum'), fx);
  const [trackers, dailyReserveReport] = await Promise.all([captureTrackers(), captureDailyReserveReport(repoRoot, archive)]);

  const draft: Draft = {
    schemaVersion: SCHEMA_VERSION,
    date,
    collectedAt,
    collector,
    asset: { symbol: 'CADD', peggedTo: 'CAD', addressSource: ISSUER_CHAINS_SOURCE },
    supply: {
      chains: supplyChains,
      total: {
        value: sumDecimals(supplyChains.map((c) => c.value)),
        chainsIncluded: supplyChains.map((c) => c.chain),
        method: 'Exact sum of the per-chain totalSupply values. Gross supply: no issuer, treasury or bridge balances are subtracted, because no issuer source names such addresses. Chains are read at different blocks within the same few minutes.',
      },
    },
    liquidity: {
      pools,
      method: 'Tokens held by each verified pool contract or vault. This is not a USD TVL; quote tokens are listed separately and not converted.',
    },
    peg,
    trackers,
    issuerDisclosures: { dailyReserveReport },
    deferred: [
      '24h DEX volume: reconstructable later from onchain swap logs; covered by Dune queries (Phase 2).',
      'Holder counts and concentration: Phase 2 (Dune).',
    ],
    notes,
  };

  const allowJumpReason = process.env.ALLOW_JUMP_REASON?.trim() || null;
  const previous = previousSnapshot(snapshotsDir, date);
  const checks = runChecks(draft, previous, allowJumpReason);
  const snapshot: Snapshot = snapshotSchema.parse({
    ...draft,
    validation: { previousSnapshot: previous?.date ?? null, allowJumpReason, checks },
  });

  for (const c of checks) console.error(`${c.passed ? 'PASS' : c.blocking ? 'FAIL' : 'WARN'} ${c.name}: ${c.detail}`);
  const failures = blockingFailures(checks);
  if (failures.length) {
    console.error(`\n${failures.length} blocking check(s) failed; snapshot NOT written.`);
    return 1;
  }
  if (dryRun) {
    process.stdout.write(serialize(snapshot));
    return 0;
  }
  mkdirSync(snapshotsDir, { recursive: true });
  console.log(`wrote ${writeSnapshotExclusive(snapshotsDir, snapshot)}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`collector failed: ${(err as Error).stack ?? err}`);
    process.exit(1);
  },
);
