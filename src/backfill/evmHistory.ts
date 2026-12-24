// A second, independent check for an EVM supply value read from archive state, for chains where
// only one public RPC still serves past state. totalSupply() at a past block needs an archive
// node; mint and burn logs do not (full nodes keep receipts), so a second RPC that cannot answer
// the eth_call can usually still return the logs.
//
// The basis: replay every ERC-20 Transfer from or to the zero address (a mint or a burn) between
// the two recorded snapshots on either side of a gap. The replay is only trusted when it turns the
// earlier recorded supply into the later one exactly. A day's archive value then counts as
// cross-checked when it equals the earlier supply plus the net mints and burns up to its block,
// with the logs read from an RPC other than the one that answered the eth_call.
import type { EvmChainConfig } from '../config.ts';
import { hostOf, jsonRpc } from '../rpc/jsonrpc.ts';

/** keccak256("Transfer(address,address,uint256)") */
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const ZERO_TOPIC = '0x' + '0'.repeat(64);

const FIRST_SPAN = 50_000n;
const MIN_SPAN = 500n;
const MAX_SPAN = 2_000_000n;
const MAX_REQUESTS = 2_000;

export interface RawLog {
  blockNumber: string;
  transactionHash: string;
  logIndex: string;
  topics: string[];
  data: string;
  removed?: boolean;
}

export interface MintBurnEvent { block: bigint; id: string; delta: bigint }

export interface EvmSupplyHistory {
  fromBlock: bigint; // block of the earlier recorded snapshot (its supply is fromRaw)
  toBlock: bigint; // block of the later recorded snapshot (its supply is toRaw)
  fromRaw: bigint;
  toRaw: bigint;
  events: MintBurnEvent[];
  logsRpcHost: string;
  requests: number;
}

/** Signed supply change of one Transfer log: + for a mint (from zero), - for a burn (to zero), 0 otherwise. */
export function mintBurnDelta(log: RawLog): bigint {
  if (log.removed) throw new Error(`log ${log.transactionHash}:${log.logIndex} was removed (reorg)`);
  if (log.topics[0]?.toLowerCase() !== TRANSFER_TOPIC || log.topics.length !== 3) return 0n;
  const value = BigInt(log.data === '0x' ? 0 : log.data);
  const from = log.topics[1]?.toLowerCase(), to = log.topics[2]?.toLowerCase();
  return (from === ZERO_TOPIC ? value : 0n) - (to === ZERO_TOPIC ? value : 0n);
}

/** Mint and burn events from two log queries, de-duplicated (a 0 -> 0 transfer appears in both). */
export function toEvents(logs: RawLog[]): MintBurnEvent[] {
  const byId = new Map<string, MintBurnEvent>();
  for (const l of logs) {
    const id = `${l.transactionHash.toLowerCase()}:${BigInt(l.logIndex)}`;
    if (byId.has(id)) continue;
    const delta = mintBurnDelta(l);
    if (delta !== 0n) byId.set(id, { block: BigInt(l.blockNumber), id, delta });
  }
  return [...byId.values()].sort((a, b) => (a.block < b.block ? -1 : a.block > b.block ? 1 : 0));
}

/** Replay must turn the earlier recorded supply into the later one, exactly. */
export function verifyEvmHistory(chain: string, fromRaw: bigint, toRaw: bigint, events: MintBurnEvent[]): void {
  const replayed = events.reduce((acc, e) => acc + e.delta, fromRaw);
  if (replayed !== toRaw) {
    throw new Error(`${chain}: mint/burn replay does not reconcile: ${fromRaw} + net = ${replayed}, but the later snapshot recorded ${toRaw}`);
  }
}

/** Raw supply at `block`, given a verified history. Valid only for fromBlock <= block <= toBlock. */
export function supplyAtBlock(h: EvmSupplyHistory, block: bigint): bigint {
  if (block < h.fromBlock || block > h.toBlock) throw new Error(`block ${block} outside proven range [${h.fromBlock}, ${h.toBlock}]`);
  return h.events.filter((e) => e.block <= block).reduce((acc, e) => acc + e.delta, h.fromRaw);
}

type GetLogs = (filter: { address: string; topics: (string | null)[]; fromBlock: string; toBlock: string }) => Promise<RawLog[]>;

/**
 * All logs for `topics` on `address` in (fromBlock, toBlock], in chunks that shrink when the RPC
 * refuses a range (most public RPCs cap the span or the result count) and grow again after success.
 */
export async function logsInRange(getLogs: GetLogs, address: string, topics: (string | null)[], fromBlock: bigint, toBlock: bigint, budget: { requests: number }): Promise<RawLog[]> {
  const out: RawLog[] = [];
  let start = fromBlock + 1n;
  let span = FIRST_SPAN;
  let lastErr = '';
  while (start <= toBlock) {
    if (budget.requests >= MAX_REQUESTS) throw new Error(`gave up after ${MAX_REQUESTS} eth_getLogs requests${lastErr ? ` (last error: ${lastErr})` : ''}`);
    const end = start + span - 1n < toBlock ? start + span - 1n : toBlock;
    budget.requests++;
    try {
      const logs = await getLogs({ address, topics, fromBlock: '0x' + start.toString(16), toBlock: '0x' + end.toString(16) });
      out.push(...logs);
      start = end + 1n;
      if (span < MAX_SPAN) span *= 2n;
    } catch (err) {
      lastErr = (err as Error).message.slice(0, 160);
      if (span <= MIN_SPAN) throw new Error(`eth_getLogs refused even ${MIN_SPAN}-block ranges: ${lastErr}`);
      span /= 2n;
      if (span < MIN_SPAN) span = MIN_SPAN;
    }
  }
  return out;
}

/**
 * Mint/burn history of `chain.token` between two recorded snapshots, from the first RPC in
 * `candidates` (excluding `excludeHosts`) that serves the whole range and reconciles.
 * Returns null with notes when none does.
 */
export async function evmMintBurnHistory(
  chain: EvmChainConfig,
  from: { block: bigint; raw: bigint },
  to: { block: bigint; raw: bigint },
  candidates: string[],
  excludeHosts: string[],
): Promise<{ history: EvmSupplyHistory | null; notes: string[] }> {
  const notes: string[] = [];
  const tried = new Set<string>(excludeHosts);
  for (const url of candidates) {
    const host = hostOf(url);
    if (tried.has(host)) continue;
    tried.add(host);
    const budget = { requests: 0 };
    try {
      const id = Number(BigInt(await jsonRpc<string>(url, 'eth_chainId', [])));
      if (id !== chain.chainId) throw new Error(`chain id ${id}, expected ${chain.chainId}`);
      const getLogs: GetLogs = (f) => jsonRpc<RawLog[]>(url, 'eth_getLogs', [f], 2);
      const mints = await logsInRange(getLogs, chain.token, [TRANSFER_TOPIC, ZERO_TOPIC], from.block, to.block, budget);
      const burns = await logsInRange(getLogs, chain.token, [TRANSFER_TOPIC, null, ZERO_TOPIC], from.block, to.block, budget);
      const events = toEvents([...mints, ...burns]);
      verifyEvmHistory(chain.name, from.raw, to.raw, events);
      return {
        history: { fromBlock: from.block, toBlock: to.block, fromRaw: from.raw, toRaw: to.raw, events, logsRpcHost: host, requests: budget.requests },
        notes,
      };
    } catch (err) {
      notes.push(`${chain.name}: mint/burn logs from ${host} not usable: ${(err as Error).message.slice(0, 200)}`);
    }
  }
  return { history: null, notes };
}
