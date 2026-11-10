import type { EvmChainConfig, SolanaChainConfig } from '../config.ts';
import { decodeUint, type EvmSession, SELECTORS } from '../rpc/evm.ts';
import { hostOf } from '../rpc/jsonrpc.ts';
import { getBlockTime, getParsedMint, getTokenSupply } from '../rpc/solana.ts';
import type { SupplyEntry } from '../schema.ts';
import { formatUnits } from '../units.ts';

export async function evmSupply(s: EvmSession): Promise<SupplyEntry> {
  const c: EvmChainConfig = s.chain;
  const dec = await s.call(c.token, SELECTORS.decimals);
  const onchainDecimals = Number(decodeUint(dec.value));
  if (onchainDecimals !== c.decimals) {
    throw new Error(`${c.name}: decimals() returned ${onchainDecimals}, issuer page says ${c.decimals}`);
  }
  const ts = await s.call(c.token, SELECTORS.totalSupply);
  const raw = decodeUint(ts.value);
  return {
    chain: c.id,
    chainName: c.name,
    token: c.token,
    decimals: c.decimals,
    raw: raw.toString(),
    value: formatUnits(raw, c.decimals),
    anchor: {
      kind: 'evm-block',
      chainId: c.chainId,
      number: s.block.number.toString(),
      hash: s.block.hash,
      timestamp: new Date(s.block.timestamp * 1000).toISOString(),
    },
    sources: ts.sources,
    crossChecked: ts.crossChecked && dec.crossChecked,
    method: `ERC-20 totalSupply() via eth_call at block ${s.block.number}, same block hash and identical result required from every healthy RPC; decimals() checked against the issuer page.`,
  };
}

/** Token-2022 extension state that would make the raw supply differ from the user-facing amount. */
export function solanaExtensionCheck(exts: { extension: string; state?: Record<string, unknown> }[]): {
  interestRate: number | null;
  transferFeeBps: number | null;
  paused: boolean | null;
  problems: string[];
} {
  const find = (name: string) => exts.find((e) => e.extension === name)?.state;
  const ib = find('interestBearingConfig');
  const tf = find('transferFeeConfig') as { newerTransferFee?: { transferFeeBasisPoints?: number } } | undefined;
  const pz = find('pausableConfig');
  const interestRate = ib ? Number(ib.currentRate) : null;
  const transferFeeBps = tf?.newerTransferFee?.transferFeeBasisPoints ?? null;
  const paused = pz ? Boolean(pz.paused) : null;
  const problems: string[] = [];
  if (interestRate !== null && interestRate !== 0) problems.push(`interest-bearing rate is ${interestRate} bps, so UI amount differs from raw supply`);
  if (transferFeeBps !== null && transferFeeBps !== 0) problems.push(`transfer fee is ${transferFeeBps} bps`);
  return { interestRate, transferFeeBps, paused, problems };
}

export async function solanaSupply(c: SolanaChainConfig): Promise<{ entry: SupplyEntry; notes: string[] }> {
  const [primary, secondary] = c.rpcs;
  if (!primary) throw new Error('Solana: no RPC configured');
  const notes: string[] = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    const a = await getTokenSupply(primary, c.mint);
    if (a.decimals !== c.decimals) throw new Error(`Solana: decimals ${a.decimals}, issuer page says ${c.decimals}`);
    const mintA = await getParsedMint(primary, c.mint, a.slot);
    if (mintA.owner !== c.tokenProgram) throw new Error(`Solana: mint owner ${mintA.owner}, expected ${c.tokenProgram}`);
    const ext = solanaExtensionCheck(mintA.extensions);
    if (ext.problems.length) throw new Error(`Solana: ${ext.problems.join('; ')}`);

    const sources: SupplyEntry['sources'] = [{ rpcHost: hostOf(primary), ok: true }];
    let crossChecked = false;
    let crossCheckSlot: number | undefined;
    if (secondary) {
      try {
        const b = await getParsedMint(secondary, c.mint, a.slot);
        crossCheckSlot = b.slot;
        sources.push({ rpcHost: hostOf(secondary), ok: true });
        if (b.supply !== a.amount) {
          if (attempt < 3) {
            notes.push(`Solana: supply moved between slots ${a.slot} and ${b.slot}; retry ${attempt}`);
            continue;
          }
          throw new Error(`Solana: RPC mismatch ${hostOf(primary)}=${a.amount}@${a.slot} ${hostOf(secondary)}=${b.supply}@${b.slot}`);
        }
        crossChecked = true;
      } catch (err) {
        if ((err as Error).message.startsWith('Solana: RPC mismatch')) throw err;
        sources.push({ rpcHost: hostOf(secondary), ok: false, error: (err as Error).message });
        notes.push('Solana: secondary RPC failed; supply not cross-checked');
      }
    }
    const blockTime = await getBlockTime(primary, a.slot);
    if (blockTime === null) throw new Error(`Solana: no block time for slot ${a.slot}`);
    return {
      notes,
      entry: {
        chain: 'solana',
        chainName: c.name,
        token: c.mint,
        decimals: c.decimals,
        raw: a.amount.toString(),
        value: formatUnits(a.amount, c.decimals),
        anchor: { kind: 'solana-slot', slot: a.slot, blockTime: new Date(blockTime * 1000).toISOString(), ...(crossCheckSlot ? { crossCheckSlot } : {}) },
        sources,
        crossChecked,
        method:
          'SPL Token-2022 getTokenSupply at finalized commitment; cross-checked against the mint account supply via getAccountInfo ' +
          '(minContextSlot = primary slot) on a second RPC. Interest-bearing rate and transfer fee verified to be 0, so raw supply equals the displayed amount.',
        extra: {
          interestRateBps: ext.interestRate,
          transferFeeBps: ext.transferFeeBps,
          paused: ext.paused,
          mintAuthority: mintA.mintAuthority,
        },
      },
    };
  }
  throw new Error('Solana: supply read did not stabilise');
}
