import { LIMITS } from '../config.ts';
import type { Anchor, Check } from '../schema.ts';
import { compareDecimals, parseUnits, sumDecimals } from '../units.ts';
import { supplyJump } from '../validate.ts';
import type { Reconstructed } from './schema.ts';

export type ReconstructedDraft = Omit<Reconstructed, 'validation'>;

const anchorTime = (a: Anchor) => Date.parse(a.kind === 'evm-block' ? a.timestamp : a.blockTime);

/**
 * Checks for a reconstructed day. Stricter than the daily collector on provenance: a past block
 * can be re-read, so an RPC that cannot serve it is a reason to retry, not to accept one source.
 */
export function reconstructedChecks(d: ReconstructedDraft, previousTotal: { date: string; value: string } | null): Check[] {
  const checks: Check[] = [];
  const add = (name: string, passed: boolean, detail: string, blocking = true) => checks.push({ name, passed, blocking, detail });
  const target = Date.parse(d.targetTime);

  const anchors: [string, Anchor][] = [
    ...d.supply.chains.map((c) => [`supply.${c.chain}`, c.anchor] as [string, Anchor]),
    ...d.liquidity.pools.map((p) => [`pool.${p.pool}`, p.anchor] as [string, Anchor]),
    ['peg.primary', d.peg.primary.anchor],
    ['peg.secondary', d.peg.secondary.anchor],
  ];
  const off = anchors.filter(([, a]) => {
    const t = anchorTime(a);
    return t > target || target - t > LIMITS.maxBlockAgeSeconds * 1000;
  });
  add('anchor-at-target', off.length === 0, off.length
    ? `outside (target - ${LIMITS.maxBlockAgeSeconds}s, target]: ${off.map(([n]) => n).join(', ')}`
    : `every anchor is at or up to ${LIMITS.maxBlockAgeSeconds}s before ${d.targetTime}`);

  const mismatched = d.supply.chains.filter((c) => parseUnits(c.value, c.decimals) !== BigInt(c.raw));
  add('supply-raw-matches-value', mismatched.length === 0, mismatched.length ? `mismatch: ${mismatched.map((c) => c.chain).join(',')}` : 'every value equals raw / 10^decimals');
  const recomputed = sumDecimals(d.supply.chains.map((c) => c.value));
  add('supply-total-is-sum', recomputed === d.supply.total.value, `sum of chains = ${recomputed}, total = ${d.supply.total.value}`);

  const single = d.supply.chains.filter((c) => !c.crossChecked).map((c) => c.chain);
  add('supply-cross-check', single.length === 0, single.length ? `not confirmed by a second RPC: ${single.join(', ')}` : 'every supply value confirmed by two RPCs');
  const singlePools = d.liquidity.pools.filter((p) => !p.crossChecked).map((p) => p.pool);
  add('pool-cross-check', singlePools.length === 0, singlePools.length ? `single-source pools: ${singlePools.join(', ')}` : 'every pool balance matched on two RPCs', false);

  for (const [name, v] of [['primary', d.peg.primary.impliedCadPerCadd], ['secondary', d.peg.secondary.impliedCadPerCadd]] as const) {
    const inBand = compareDecimals(v, LIMITS.pegBand.min) >= 0 && compareDecimals(v, LIMITS.pegBand.max) <= 0;
    add(`peg-band-${name}`, inBand, `${v} CAD vs band [${LIMITS.pegBand.min}, ${LIMITS.pegBand.max}]`);
  }
  add('fx-same-day', d.peg.fx.sameDayAsSnapshot, `FX observation ${d.peg.fx.observationDate} for ${d.date}`, false);

  if (previousTotal) {
    const j = supplyJump(previousTotal.value, d.supply.total.value);
    add('supply-move', j === null, j ? `total ${j} vs ${previousTotal.date}; values are cross-checked at pinned blocks` : `within limits vs ${previousTotal.date}`, false);
  }
  return checks;
}
