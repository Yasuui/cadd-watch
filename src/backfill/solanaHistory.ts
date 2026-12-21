// Solana has no "read at a past slot" for token supply. To reconstruct the supply on a past
// day we replay history instead: every successful transaction that touched the mint between two
// recorded snapshots, with its net change in token balances for this mint (a mint shows up as a
// net increase, a burn as a net decrease, a transfer nets to zero). The replay is only trusted
// when it reproduces the later recorded supply exactly from the earlier one.
import type { SolanaChainConfig } from '../config.ts';
import { hostOf, jsonRpc } from '../rpc/jsonrpc.ts';
import { getBlockTime } from '../rpc/solana.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PAGE = 1000;
const MAX_PAGES = 60;
/** Highest transaction version this replay can read (v1 transactions are live on mainnet). */
const MAX_TX_VERSION = 1;

export interface TokenBalance { mint: string; accountIndex: number; uiTokenAmount: { amount: string } }
export interface TxMeta { err: unknown; preTokenBalances?: TokenBalance[] | null; postTokenBalances?: TokenBalance[] | null }

/** Net raw change of `mint` balances across all accounts in one transaction. */
export function netMintDelta(meta: TxMeta, mint: string): bigint {
  if (meta.err) return 0n;
  const sum = (bals: TokenBalance[] | null | undefined) =>
    (bals ?? []).filter((b) => b.mint === mint).reduce((acc, b) => acc + BigInt(b.uiTokenAmount.amount), 0n);
  return sum(meta.postTokenBalances) - sum(meta.preTokenBalances);
}

export interface SupplyEvent { slot: number; signature: string; delta: bigint }

export interface SupplyHistory {
  fromSlot: number;
  toSlot: number;
  fromRaw: bigint;
  toRaw: bigint;
  transactionsChecked: number;
  events: SupplyEvent[]; // only transactions with a non-zero net delta
  signatureSetCrossChecked: boolean;
  sources: { rpcHost: string; ok: boolean; error?: string }[];
}

/** Raw supply at `slot`, given a verified history. Valid only for fromSlot <= slot <= toSlot. */
export function supplyAtSlot(h: SupplyHistory, slot: number): bigint {
  if (slot < h.fromSlot || slot > h.toSlot) throw new Error(`slot ${slot} outside proven range [${h.fromSlot}, ${h.toSlot}]`);
  return h.events.filter((e) => e.slot <= slot).reduce((acc, e) => acc + e.delta, h.fromRaw);
}

/** Replay must turn the earlier recorded supply into the later one, exactly. */
export function verifyHistory(fromRaw: bigint, toRaw: bigint, events: SupplyEvent[]): void {
  const replayed = events.reduce((acc, e) => acc + e.delta, fromRaw);
  if (replayed !== toRaw) {
    throw new Error(`Solana replay does not reconcile: ${fromRaw} + net changes = ${replayed}, but the later snapshot recorded ${toRaw}`);
  }
}

interface SigInfo { signature: string; slot: number; err: unknown }

/** Successful signatures that reference the mint with fromSlot < slot <= toSlot, newest first. */
async function signaturesInRange(url: string, mint: string, fromSlot: number, toSlot: number): Promise<SigInfo[]> {
  const out: SigInfo[] = [];
  let before: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const opts: Record<string, unknown> = { limit: PAGE, commitment: 'finalized' };
    if (before) opts.before = before;
    const batch = await jsonRpc<SigInfo[]>(url, 'getSignaturesForAddress', [mint, opts]);
    for (const s of batch) if (s.slot > fromSlot && s.slot <= toSlot && !s.err) out.push(s);
    const last = batch[batch.length - 1];
    if (!last || batch.length < PAGE || last.slot <= fromSlot) return out;
    before = last.signature;
    await sleep(200);
  }
  throw new Error(`${hostOf(url)}: more than ${MAX_PAGES * PAGE} signatures to page through; refusing a partial replay`);
}

/**
 * getTransaction with patient backoff. Public RPCs rate-limit this call hard (HTTP 429), so a
 * transaction is retried on each RPC in turn with growing waits before the replay gives up.
 */
async function fetchTransaction(rpcs: string[], signature: string): Promise<{ meta: TxMeta | null } | null> {
  let last: unknown;
  for (let attempt = 0; attempt < 8; attempt++) {
    const url = rpcs[attempt % rpcs.length] as string;
    try {
      return await jsonRpc<{ meta: TxMeta | null } | null>(url, 'getTransaction', [
        signature,
        { encoding: 'jsonParsed', maxSupportedTransactionVersion: MAX_TX_VERSION, commitment: 'finalized' },
      ], 1);
    } catch (err) {
      last = err;
      await sleep(Math.min(30_000, 1500 * 2 ** attempt));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

export async function replaySupply(
  c: SolanaChainConfig,
  from: { slot: number; raw: bigint },
  to: { slot: number; raw: bigint },
  extraRpcs: string[] = [],
): Promise<SupplyHistory> {
  const rpcs = [...new Set([...c.rpcs, ...extraRpcs])];
  const primary = rpcs[0];
  if (!primary) throw new Error('Solana: no RPC configured');
  const sources: SupplyHistory['sources'] = [];
  const sigs = await signaturesInRange(primary, c.mint, from.slot, to.slot);
  sources.push({ rpcHost: hostOf(primary), ok: true });

  // Cross-check the transaction set on the first other RPC that serves this much history.
  let signatureSetCrossChecked = false;
  let confirmedBy: string | undefined;
  for (const url of rpcs.slice(1)) {
    try {
      const other = await signaturesInRange(url, c.mint, from.slot, to.slot);
      const a = new Set(sigs.map((s) => s.signature));
      const b = new Set(other.map((s) => s.signature));
      if (a.size !== b.size || ![...a].every((x) => b.has(x))) throw new Error(`signature sets differ (${a.size} vs ${b.size}); history not served this far back`);
      signatureSetCrossChecked = true;
      confirmedBy = url;
      sources.push({ rpcHost: hostOf(url), ok: true });
      break;
    } catch (err) {
      sources.push({ rpcHost: hostOf(url), ok: false, error: (err as Error).message.slice(0, 200) });
    }
  }

  console.log(`  Solana: ${sigs.length} successful transactions reference the mint in (${from.slot}, ${to.slot}]`);
  const txRpcs = confirmedBy ? [primary, confirmedBy] : [primary];
  const events: SupplyEvent[] = [];
  for (const [i, s] of sigs.entries()) {
    const tx = await fetchTransaction(txRpcs, s.signature);
    if (!tx?.meta) throw new Error(`Solana: transaction ${s.signature} has no metadata; refusing a partial replay`);
    const delta = netMintDelta(tx.meta, c.mint);
    if (delta !== 0n) events.push({ slot: s.slot, signature: s.signature, delta });
    if ((i + 1) % 100 === 0) console.log(`  Solana: ${i + 1}/${sigs.length} transactions read`);
    await sleep(250);
  }
  events.sort((x, y) => x.slot - y.slot);
  verifyHistory(from.raw, to.raw, events);
  return {
    fromSlot: from.slot,
    toSlot: to.slot,
    fromRaw: from.raw,
    toRaw: to.raw,
    transactionsChecked: sigs.length,
    events,
    signatureSetCrossChecked,
    sources,
  };
}

/** Latest produced slot at or before targetUnix within [lo, hi]. Skipped slots are stepped over. */
export async function slotAtOrBefore(url: string, targetUnix: number, lo: number, hi: number): Promise<{ slot: number; blockTime: number }> {
  const timeOf = async (slot: number): Promise<{ slot: number; blockTime: number }> => {
    for (let s = slot; s > slot - 64 && s >= lo; s--) {
      try {
        const t = await getBlockTime(url, s);
        if (t !== null) return { slot: s, blockTime: t };
      } catch {
        // skipped or unavailable slot: step back
      }
    }
    throw new Error(`Solana: no block time found near slot ${slot}`);
  };
  let a = await timeOf(lo);
  if (a.blockTime > targetUnix) throw new Error('Solana: target is before the proven range');
  let b = hi;
  while (b - a.slot > 1) {
    const mid = Math.floor((a.slot + b) / 2);
    const m = await timeOf(mid);
    if (m.slot <= a.slot) { b = mid; continue; }
    if (m.blockTime <= targetUnix) a = m;
    else b = m.slot;
  }
  return a;
}
