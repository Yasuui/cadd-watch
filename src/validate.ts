import { LIMITS } from './config.ts';
import type { Anchor, Check, Snapshot } from './schema.ts';
import { compareDecimals, parseUnits, SCALE, sumDecimals } from './units.ts';

export type Draft = Omit<Snapshot, 'validation'>;

function anchorTime(a: Anchor): string {
  return a.kind === 'evm-block' ? a.timestamp : a.blockTime;
}

/** Relative-and-absolute jump rule. Returns null when fine, else a description. */
export function supplyJump(prev: string, curr: string): string | null {
  const p = parseUnits(prev, SCALE), c = parseUnits(curr, SCALE);
  const delta = c > p ? c - p : p - c;
  const absLimit = LIMITS.supplyJumpAbsolute * 10n ** BigInt(SCALE);
  if (delta <= absLimit) return null;
  // delta / p > ratio  <=>  delta * 1000 > p * ratio * 1000
  const ratioMilli = BigInt(Math.round(LIMITS.supplyJumpRatio * 1000));
  if (p > 0n && delta * 1000n <= p * ratioMilli) return null;
  return `changed from ${prev} to ${curr} (more than ${LIMITS.supplyJumpRatio * 100}% and more than ${LIMITS.supplyJumpAbsolute} CADD)`;
}

export function runChecks(draft: Draft, previous: Snapshot | null, allowJumpReason: string | null): Check[] {
  const checks: Check[] = [];
  const add = (name: string, passed: boolean, detail: string, blocking = true) => checks.push({ name, passed, blocking, detail });

  // Freshness of every anchor relative to collection time.
  const collected = Date.parse(draft.collectedAt);
  const anchors: [string, Anchor][] = [
    ...draft.supply.chains.map((c) => [`supply.${c.chain}`, c.anchor] as [string, Anchor]),
    ...draft.liquidity.pools.map((p) => [`pool.${p.pool}`, p.anchor] as [string, Anchor]),
  ];
  const stale = anchors.filter(([, a]) => Math.abs(collected - Date.parse(anchorTime(a))) / 1000 > LIMITS.maxBlockAgeSeconds);
  add('anchor-freshness', stale.length === 0, stale.length ? `stale: ${stale.map(([n, a]) => `${n}@${anchorTime(a)}`).join(', ')}` : `all anchors within ${LIMITS.maxBlockAgeSeconds}s of collectedAt`);

  // Raw and value agree, and total equals the sum of chains.
  const mismatched = draft.supply.chains.filter((c) => parseUnits(c.value, c.decimals) !== BigInt(c.raw));
  add('supply-raw-matches-value', mismatched.length === 0, mismatched.length ? `mismatch: ${mismatched.map((c) => c.chain).join(',')}` : 'every value equals raw / 10^decimals');
  const recomputed = sumDecimals(draft.supply.chains.map((c) => c.value));
  add('supply-total-is-sum', recomputed === draft.supply.total.value, `sum of chains = ${recomputed}, total = ${draft.supply.total.value}`);

  // Cross-checking is reported but does not block: an RPC outage should not erase a day from the record.
  const single = [...draft.supply.chains.filter((c) => !c.crossChecked).map((c) => c.chain), ...draft.liquidity.pools.filter((p) => !p.crossChecked).map((p) => p.pool),
    ...(['primary', 'secondary'] as const).filter((k) => draft.peg[k].crossChecked === false).map((k) => `peg.${k}`)];
  add('rpc-cross-check', single.length === 0, single.length ? `single-source values: ${single.join(', ')}` : 'every onchain value matched on two RPCs', false);

  // Day-over-day jumps. The total is the alarm for mints, burns and bad reads, so it always blocks.
  // A single chain can move past the limit when supply migrates between chains (Base to Tempo in
  // Dec 2026). When two independent RPCs agreed on that chain's value at a pinned block, the move is
  // recorded as a warning instead of blocking the day. A single-source per-chain jump still blocks.
  if (previous) {
    const jumps: string[] = [];
    const shifts: string[] = [];
    for (const c of draft.supply.chains) {
      const prev = previous.supply.chains.find((x) => x.chain === c.chain);
      if (!prev) continue;
      const j = supplyJump(prev.value, c.value);
      if (!j) continue;
      if (c.crossChecked) shifts.push(`${c.chain} ${j}`);
      else jumps.push(`${c.chain} ${j} (single-source read)`);
    }
    const jt = supplyJump(previous.supply.total.value, draft.supply.total.value);
    if (jt) jumps.push(`total ${jt}`);
    if (jumps.length && allowJumpReason) add('supply-jump', true, `override (${allowJumpReason}): ${jumps.join('; ')}`);
    else add('supply-jump', jumps.length === 0, jumps.length ? jumps.join('; ') : `within limits vs ${previous.date}`);
    add('supply-chain-shift', shifts.length === 0, shifts.length ? `cross-checked on two RPCs vs ${previous.date}: ${shifts.join('; ')}` : `no per-chain move past the limits vs ${previous.date}`, false);
  } else {
    add('supply-jump', true, 'no previous snapshot; baseline', false);
  }

  // Peg sanity band. Never clamped.
  for (const [name, v] of [['primary', draft.peg.primary.impliedCadPerCadd], ['secondary', draft.peg.secondary.impliedCadPerCadd]] as const) {
    const inBand = compareDecimals(v, LIMITS.pegBand.min) >= 0 && compareDecimals(v, LIMITS.pegBand.max) <= 0;
    add(`peg-band-${name}`, inBand, `${v} CAD vs band [${LIMITS.pegBand.min}, ${LIMITS.pegBand.max}]`);
  }
  add('fx-same-day', draft.peg.fx.sameDayAsSnapshot, `FX observation ${draft.peg.fx.observationDate} for snapshot ${draft.date}`, false);

  const trackerErrors = Object.entries(draft.trackers).filter(([, t]) => t.status !== 'ok').map(([k]) => k);
  add('trackers-captured', trackerErrors.length === 0, trackerErrors.length ? `failed: ${trackerErrors.join(', ')}` : 'all captured', false);
  add('issuer-report-captured', draft.issuerDisclosures.dailyReserveReport.status === 'ok', draft.issuerDisclosures.dailyReserveReport.error ?? 'captured', false);
  return checks;
}

export function blockingFailures(checks: Check[]): Check[] {
  return checks.filter((c) => c.blocking && !c.passed);
}
