import { PEG, POOLS, type PoolConfig } from '../config.ts';
import type { FxObservation } from '../fx/boc.ts';
import { combineReads, decodeUint, type EvmSession, padWord, SELECTORS } from '../rpc/evm.ts';
import type { Peg } from '../schema.ts';
import { divDecimals, formatUnits, mulDecimals, sqrtPriceX96ToPrice } from '../units.ts';
import { verifyEvmPool } from './liquidity.ts';

function poolByAddress<K extends PoolConfig['kind']>(addr: string, kind: K): Extract<PoolConfig, { kind: K }> {
  const p = POOLS.find((x) => x.address === addr && x.kind === kind);
  if (!p) throw new Error(`peg pool ${addr} (${kind}) not in POOLS`);
  return p as Extract<PoolConfig, { kind: K }>;
}

/** USDC per CADD from a CL pool's sqrtPriceX96, given which side CADD is on. */
export function clUsdcPerCadd(sqrtPriceX96: bigint, caddIndex: 0 | 1, caddDecimals: number, usdcDecimals: number): string {
  if (caddIndex === 0) return sqrtPriceX96ToPrice(sqrtPriceX96, caddDecimals, usdcDecimals);
  const cadPerUsdc = sqrtPriceX96ToPrice(sqrtPriceX96, usdcDecimals, caddDecimals);
  return divDecimals('1', cadPerUsdc);
}

export async function computePeg(base: EvmSession, eth: EvmSession, fx: FxObservation): Promise<Peg> {
  // Primary: Base CL CADD/USDC spot price.
  const cl = poolByAddress(PEG.primaryPool, 'cl');
  const { caddIndex } = await verifyEvmPool(base, cl);
  const slot0 = await base.call(cl.address, SELECTORS.slot0);
  const sqrtP = decodeUint(slot0.value, 0);
  const usdcPerCadd = clUsdcPerCadd(sqrtP, caddIndex, 18, cl.quote.decimals);

  // Secondary: Ethereum Curve CADD/USDC executable quote (pool fee and price impact included).
  const cv = poolByAddress(PEG.secondaryPool, 'curve');
  const v = await verifyEvmPool(eth, cv);
  const i = BigInt(v.caddIndex), j = BigInt(1 - v.caddIndex);
  const dx = PEG.secondaryQuoteAmountCadd * 10n ** 18n;
  const dyRes = await eth.call(cv.address, SELECTORS.getDyUint + padWord(i) + padWord(j) + padWord(dx));
  const dy = decodeUint(dyRes.value);
  const quoteOut = formatUnits(dy, cv.quote.decimals);
  const quoteIn = PEG.secondaryQuoteAmountCadd.toString();
  const secondaryPrice = divDecimals(quoteOut, quoteIn);

  const anchor = (s: EvmSession) => ({
    kind: 'evm-block' as const,
    chainId: s.chain.chainId,
    number: s.block.number.toString(),
    hash: s.block.hash,
    timestamp: new Date(s.block.timestamp * 1000).toISOString(),
  });

  return {
    fx: { series: 'FXUSDCAD', ...fx },
    primary: {
      venue: cl.label,
      pool: cl.address,
      chain: 'base',
      anchor: anchor(base),
      sqrtPriceX96: sqrtP.toString(),
      usdcPerCadd,
      impliedCadPerCadd: mulDecimals(usdcPerCadd, fx.usdcad),
      ...combineReads(slot0),
      method:
        'Spot price from slot0().sqrtPriceX96 at the pinned block: (sqrtPriceX96^2 / 2^192) x 10^(18-6) USDC per CADD, ' +
        'multiplied by the Bank of Canada USD/CAD daily average. Truncated to 18 decimal places.',
    },
    secondary: {
      venue: cv.label,
      pool: cv.address,
      chain: 'ethereum',
      anchor: anchor(eth),
      quoteInCadd: quoteIn,
      quoteOutUsdc: quoteOut,
      usdcPerCadd: secondaryPrice,
      impliedCadPerCadd: mulDecimals(secondaryPrice, fx.usdcad),
      ...combineReads(dyRes),
      method:
        `get_dy(${i}, ${j}, ${quoteIn} CADD) at the pinned block: USDC received for selling ${quoteIn} CADD, pool fee and price impact included, ` +
        'divided by the amount and multiplied by the Bank of Canada USD/CAD daily average.',
    },
    assumptions: [
      '1 USDC = 1 USD. USDC is not converted at a market rate.',
      'The Bank of Canada rate is a daily average for its observation date; pool prices are point-in-time at the stated block. The two are not simultaneous.',
      'This is an implied CAD value from thin onchain liquidity, not an exchange quote and not an issuer redemption price.',
    ],
  };
}
