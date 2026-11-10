import { CADD_EVM, type PoolConfig, type SolanaChainConfig } from '../config.ts';
import { decodeAddress, decodeUint, type EvmSession, padWord, sameAddress, SELECTORS } from '../rpc/evm.ts';
import { hostOf } from '../rpc/jsonrpc.ts';
import { getBlockTime, getRawAccount, getTokenAccounts, parseWhirlpool } from '../rpc/solana.ts';
import type { PoolEntry } from '../schema.ts';
import { formatUnits } from '../units.ts';

function anchorOf(s: EvmSession): PoolEntry['anchor'] {
  return {
    kind: 'evm-block',
    chainId: s.chain.chainId,
    number: s.block.number.toString(),
    hash: s.block.hash,
    timestamp: new Date(s.block.timestamp * 1000).toISOString(),
  };
}

/** Confirms the pool's two tokens (and factory for CL pools) match config. Returns token order. */
export async function verifyEvmPool(s: EvmSession, p: Extract<PoolConfig, { kind: 'cl' | 'curve' }>): Promise<{ caddIndex: 0 | 1; evidence: string }> {
  let t0: string, t1: string, evidence: string;
  if (p.kind === 'cl') {
    t0 = decodeAddress((await s.call(p.address, SELECTORS.token0)).value);
    t1 = decodeAddress((await s.call(p.address, SELECTORS.token1)).value);
    const factory = decodeAddress((await s.call(p.address, SELECTORS.factory)).value);
    if (!sameAddress(factory, p.factory)) throw new Error(`${p.label}: factory ${factory}, expected ${p.factory}`);
    evidence = `token0()/token1() and factory() = ${factory} read onchain`;
  } else {
    t0 = decodeAddress((await s.call(p.address, SELECTORS.coins + padWord(0n))).value);
    t1 = decodeAddress((await s.call(p.address, SELECTORS.coins + padWord(1n))).value);
    evidence = 'coins(0)/coins(1) read onchain';
  }
  const pair = [t0, t1];
  const caddIndex = pair.findIndex((t) => sameAddress(t, CADD_EVM));
  const other = pair[1 - caddIndex];
  if (caddIndex < 0 || !other || !sameAddress(other, p.quote.address)) {
    throw new Error(`${p.label}: tokens ${t0}/${t1} do not match CADD/${p.quote.symbol}`);
  }
  return { caddIndex: caddIndex as 0 | 1, evidence };
}

export async function evmPoolBalances(s: EvmSession, p: Extract<PoolConfig, { kind: 'cl' | 'curve' }>): Promise<PoolEntry> {
  const { evidence } = await verifyEvmPool(s, p);
  const caddRes = await s.call(CADD_EVM, SELECTORS.balanceOf + padWord(p.address));
  const quoteRes = await s.call(p.quote.address, SELECTORS.balanceOf + padWord(p.address));
  const cadd = decodeUint(caddRes.value);
  const quote = decodeUint(quoteRes.value);
  return {
    chain: p.chain,
    pool: p.address,
    label: p.label,
    venueEvidence: evidence,
    anchor: anchorOf(s),
    caddHeld: { raw: cadd.toString(), value: formatUnits(cadd, 18), decimals: 18 },
    quoteHeld: { symbol: p.quote.symbol, token: p.quote.address, raw: quote.toString(), value: formatUnits(quote, p.quote.decimals), decimals: p.quote.decimals },
    sources: caddRes.sources,
    crossChecked: caddRes.crossChecked && quoteRes.crossChecked,
    method: `ERC-20 balanceOf(pool) for CADD and ${p.quote.symbol} at block ${s.block.number}, identical on every healthy RPC. Includes all tokens held by the pool contract (for CL pools, uncollected fees too).`,
  };
}

export async function whirlpoolBalances(
  sol: SolanaChainConfig,
  p: Extract<PoolConfig, { kind: 'whirlpool' }>,
): Promise<{ entry: PoolEntry; notes: string[] }> {
  const [primary, secondary] = sol.rpcs;
  if (!primary) throw new Error('Solana: no RPC configured');
  const notes: string[] = [];
  const acct = await getRawAccount(primary, p.address);
  if (acct.owner !== p.program) throw new Error(`${p.label}: owner program ${acct.owner}, expected ${p.program}`);
  const wp = parseWhirlpool(acct.data);
  const mints = [wp.mintA, wp.mintB];
  const caddIdx = mints.indexOf(sol.mint);
  const otherMint = mints[1 - caddIdx];
  if (caddIdx < 0 || otherMint !== p.quote.address) throw new Error(`${p.label}: mints ${wp.mintA}/${wp.mintB} do not match CADD/${p.quote.symbol}`);
  const vaults = caddIdx === 0 ? [wp.vaultA, wp.vaultB] : [wp.vaultB, wp.vaultA];

  const read = async (url: string) => {
    const r = await getTokenAccounts(url, vaults);
    const [c, q] = r.accounts;
    if (!c || !q || c.mint !== sol.mint || q.mint !== p.quote.address || c.owner !== p.address || q.owner !== p.address) {
      throw new Error(`${p.label}: vault accounts do not belong to this pool and mint pair`);
    }
    return { slot: r.slot, cadd: c.amount, quote: q.amount };
  };

  let a = await read(primary);
  const sources: PoolEntry['sources'] = [{ rpcHost: hostOf(primary), ok: true }];
  let crossChecked = false;
  let crossCheckSlot: number | undefined;
  if (secondary) {
    for (let attempt = 1; attempt <= 3 && !crossChecked; attempt++) {
      try {
        const b = await read(secondary);
        crossCheckSlot = b.slot;
        if (b.cadd === a.cadd && b.quote === a.quote) crossChecked = true;
        else a = await read(primary);
      } catch (err) {
        sources.push({ rpcHost: hostOf(secondary), ok: false, error: (err as Error).message });
        break;
      }
    }
    if (!sources.some((x) => x.rpcHost === hostOf(secondary))) sources.push({ rpcHost: hostOf(secondary), ok: true });
    if (!crossChecked) notes.push(`${p.label}: secondary RPC did not return identical vault balances (pool state can move between slots); primary values recorded, not cross-checked`);
  }
  const blockTime = await getBlockTime(primary, a.slot);
  if (blockTime === null) throw new Error(`Solana: no block time for slot ${a.slot}`);
  return {
    notes,
    entry: {
      chain: 'solana',
      pool: p.address,
      label: p.label,
      venueEvidence: `account owned by Orca Whirlpool program ${p.program}; token mints decoded from account data`,
      anchor: { kind: 'solana-slot', slot: a.slot, blockTime: new Date(blockTime * 1000).toISOString(), ...(crossCheckSlot ? { crossCheckSlot } : {}) },
      caddHeld: { raw: a.cadd.toString(), value: formatUnits(a.cadd, sol.decimals), decimals: sol.decimals },
      quoteHeld: { symbol: p.quote.symbol, token: p.quote.address, raw: a.quote.toString(), value: formatUnits(a.quote, p.quote.decimals), decimals: p.quote.decimals },
      sources,
      crossChecked,
      method: 'Token balances of the pool vault accounts (decoded from the Whirlpool account) via getMultipleAccounts at finalized commitment; vault owner and mint verified.',
    },
  };
}
