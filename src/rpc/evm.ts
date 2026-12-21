import type { EvmChainConfig } from '../config.ts';
import { hostOf, jsonRpc } from './jsonrpc.ts';

export const SELECTORS = {
  totalSupply: '0x18160ddd',
  decimals: '0x313ce567',
  symbol: '0x95d89b41',
  balanceOf: '0x70a08231',
  token0: '0x0dfe1681',
  token1: '0xd21220a7',
  factory: '0xc45a0155',
  slot0: '0x3850c7bd',
  coins: '0xc6610657', // coins(uint256)
  getDyUint: '0x556d6e9f', // get_dy(uint256,uint256,uint256), Curve crypto pools (int128 variant reverts on this pool)
} as const;

export function padWord(hexOrBigint: string | bigint): string {
  const h = typeof hexOrBigint === 'bigint' ? hexOrBigint.toString(16) : hexOrBigint.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]*$/.test(h) || h.length > 64) throw new Error(`cannot pad ${hexOrBigint}`);
  return h.padStart(64, '0');
}

function words(hex: string): string[] {
  const h = hex.replace(/^0x/, '');
  if (h.length === 0 || h.length % 64 !== 0) throw new Error(`ABI data length ${h.length} is not a multiple of 32 bytes`);
  return h.match(/.{64}/g) ?? [];
}

export function decodeUint(hex: string, index = 0): bigint {
  const w = words(hex)[index];
  if (w === undefined) throw new Error(`no word ${index}`);
  return BigInt('0x' + w);
}

export function decodeAddress(hex: string, index = 0): string {
  const w = words(hex)[index];
  if (w === undefined) throw new Error(`no word ${index}`);
  if (!/^0{24}/.test(w)) throw new Error('word is not an address');
  return '0x' + w.slice(24);
}

/** ABI dynamic string, with a bytes32 fallback for old tokens. */
export function decodeString(hex: string): string {
  const ws = words(hex);
  if (ws.length === 1) return Buffer.from(ws[0] ?? '', 'hex').toString('utf8').replace(/\0+$/, '');
  const offset = Number(BigInt('0x' + ws[0]) / 32n);
  const len = Number(BigInt('0x' + ws[offset]));
  const data = ws.slice(offset + 1).join('').slice(0, len * 2);
  return Buffer.from(data, 'hex').toString('utf8');
}

export const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export interface PinnedBlock {
  number: bigint;
  hash: string;
  timestamp: number;
}

interface RawBlock { number: string; hash: string; timestamp: string }

export async function chainIdOf(url: string): Promise<number> {
  return Number(BigInt(await jsonRpc<string>(url, 'eth_chainId', [])));
}

export async function getBlock(url: string, n: bigint): Promise<PinnedBlock> {
  const b = await jsonRpc<RawBlock | null>(url, 'eth_getBlockByNumber', ['0x' + n.toString(16), false]);
  if (!b) throw new Error(`${hostOf(url)}: block ${n} not found`);
  return { number: BigInt(b.number), hash: b.hash.toLowerCase(), timestamp: Number(BigInt(b.timestamp)) };
}

export interface CrossRead {
  value: string; // raw hex return data
  sources: { rpcHost: string; ok: boolean; error?: string }[];
  crossChecked: boolean;
}

async function healthyRpcs(chain: EvmChainConfig): Promise<{ healthy: string[]; notes: string[] }> {
  const notes: string[] = [];
  const healthy: string[] = [];
  for (const url of chain.rpcs) {
    try {
      const id = await chainIdOf(url);
      if (id !== chain.chainId) throw new Error(`chain id ${id}, expected ${chain.chainId}`);
      healthy.push(url);
    } catch (err) {
      notes.push(`${chain.name}: RPC ${hostOf(url)} unusable: ${(err as Error).message}`);
    }
  }
  if (!healthy[0]) throw new Error(`${chain.name}: no healthy RPC (${notes.join('; ')})`);
  return { healthy, notes };
}

/**
 * Highest block number <= head whose timestamp is <= targetUnix. Interpolates on timestamps
 * (blocks are roughly evenly spaced) and falls back to bisection, so it needs a handful of
 * reads instead of log2(head). Throws if the target is before genesis or not before head.
 */
export async function blockAtOrBefore(
  read: (n: bigint) => Promise<{ timestamp: number }>,
  head: bigint,
  targetUnix: number,
): Promise<bigint> {
  let hi = head;
  let tHi = (await read(hi)).timestamp;
  if (tHi <= targetUnix) throw new Error(`target ${new Date(targetUnix * 1000).toISOString()} is not before the chain head`);
  let lo = 0n;
  let tLo = (await read(lo)).timestamp;
  if (tLo > targetUnix) throw new Error('target is before genesis');
  // invariant: ts(lo) <= target < ts(hi)
  for (let step = 0; hi - lo > 1n; step++) {
    let mid: bigint;
    if (step % 2 === 0 && tHi > tLo) {
      mid = lo + ((hi - lo) * BigInt(targetUnix - tLo)) / BigInt(tHi - tLo);
      if (mid <= lo) mid = lo + 1n;
      if (mid >= hi) mid = hi - 1n;
    } else {
      mid = (lo + hi) / 2n;
    }
    const t = (await read(mid)).timestamp;
    if (t <= targetUnix) { lo = mid; tLo = t; } else { hi = mid; tHi = t; }
  }
  return lo;
}

const archiveRpcCache = new Map<string, Promise<{ archive: string[]; notes: string[]; head: bigint }>>();

/** RPCs (at most two) that serve a block and an eth_call at `targetUnix`. Probed once per chain per run. */
async function probeArchiveRpcs(chain: EvmChainConfig, targetUnix: number): Promise<{ archive: string[]; notes: string[]; head: bigint }> {
  const { healthy, notes } = await healthyRpcs(chain);
  const head = BigInt(await jsonRpc<string>(healthy[0] as string, 'eth_blockNumber', []));
  const archive: string[] = [];
  for (const url of healthy) {
    try {
      const probe = await blockAtOrBefore((b) => getBlock(url, b), head, targetUnix);
      await jsonRpc<string>(url, 'eth_call', [{ to: chain.token, data: SELECTORS.totalSupply }, '0x' + probe.toString(16)], 1);
      archive.push(url);
    } catch (err) {
      notes.push(`${chain.name}: RPC ${hostOf(url)} cannot serve archive state: ${(err as Error).message.slice(0, 160)}`);
    }
    if (archive.length === 2) break;
  }
  return { archive, notes, head };
}

/**
 * An EVM chain session: verifies chain IDs, pins one block that both RPCs agree on (same hash),
 * then answers every eth_call at that block from both RPCs and requires identical results.
 */
export class EvmSession {
  readonly chain: EvmChainConfig;
  readonly block: PinnedBlock;
  readonly healthy: string[];
  readonly notes: string[];

  private constructor(chain: EvmChainConfig, block: PinnedBlock, healthy: string[], notes: string[]) {
    this.chain = chain;
    this.block = block;
    this.healthy = healthy;
    this.notes = notes;
  }

  static async open(chain: EvmChainConfig): Promise<EvmSession> {
    const { healthy, notes } = await healthyRpcs(chain);
    const primary = healthy[0] as string;
    const head = BigInt(await jsonRpc<string>(primary, 'eth_blockNumber', []));
    return EvmSession.pin(chain, healthy, notes, head - BigInt(chain.confirmations));
  }

  /**
   * Opens a session pinned to the last block at or before `targetUnix` (seconds). Used to
   * reconstruct a past day: every eth_call then needs archive state, and the same block hash
   * and identical results are still required from every healthy RPC.
   */
  static async openAt(chain: EvmChainConfig, targetUnix: number, extraRpcs: string[] = []): Promise<EvmSession> {
    const key = `${chain.id}|${extraRpcs.join(',')}`;
    let found = archiveRpcCache.get(key);
    if (!found) {
      found = probeArchiveRpcs({ ...chain, rpcs: [...new Set([...chain.rpcs, ...extraRpcs])] }, targetUnix);
      archiveRpcCache.set(key, found);
    }
    const { archive, notes, head } = await found;
    const primary = archive[0];
    if (!primary) throw new Error(`${chain.name}: no RPC serves archive state (${notes.join('; ')})`);
    const n = await blockAtOrBefore((b) => getBlock(primary, b), head, targetUnix);
    return EvmSession.pin(chain, [...archive], [...notes], n);
  }

  private static async pin(chain: EvmChainConfig, healthy: string[], notes: string[], n: bigint): Promise<EvmSession> {
    const primary = healthy[0] as string;
    const block = await getBlock(primary, n);
    for (const url of healthy.slice(1)) {
      let other: PinnedBlock;
      try {
        other = await getBlock(url, n);
      } catch (err) {
        notes.push(`${chain.name}: RPC ${hostOf(url)} could not serve block ${n}: ${(err as Error).message}`);
        healthy.splice(healthy.indexOf(url), 1);
        continue;
      }
      if (other.hash !== block.hash) {
        throw new Error(`${chain.name}: block ${n} hash mismatch ${hostOf(primary)}=${block.hash} ${hostOf(url)}=${other.hash}`);
      }
    }
    if (healthy.length < 2) notes.push(`${chain.name}: only one healthy RPC; values are not cross-checked`);
    return new EvmSession(chain, block, healthy, notes);
  }

  get blockTag(): string {
    return '0x' + this.block.number.toString(16);
  }

  async call(to: string, data: string): Promise<CrossRead> {
    const results: { url: string; value?: string; error?: string }[] = [];
    for (const url of this.healthy) {
      try {
        results.push({ url, value: await jsonRpc<string>(url, 'eth_call', [{ to, data }, this.blockTag]) });
      } catch (err) {
        results.push({ url, error: (err as Error).message });
      }
    }
    const ok = results.filter((r) => r.value !== undefined);
    const first = ok[0];
    if (!first?.value) throw new Error(`${this.chain.name}: eth_call ${data.slice(0, 10)} on ${to} failed on all RPCs: ${results.map((r) => r.error).join(" | ")}`);
    const mismatch = ok.find((r) => r.value !== first.value);
    if (mismatch) {
      throw new Error(
        `${this.chain.name}: RPC mismatch at block ${this.block.number} for ${data.slice(0, 10)} on ${to}: ` +
          `${hostOf(first.url)}=${first.value} ${hostOf(mismatch.url)}=${mismatch.value}`,
      );
    }
    return {
      value: first.value,
      sources: results.map((r) => ({ rpcHost: hostOf(r.url), ok: r.value !== undefined, ...(r.error ? { error: r.error } : {}) })),
      crossChecked: ok.length >= 2,
    };
  }

  rpcHosts(): string[] {
    return this.healthy.map(hostOf);
  }
}
