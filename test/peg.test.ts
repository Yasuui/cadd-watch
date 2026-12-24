import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, pickObservation, type ValetResponse } from '../src/fx/boc.ts';
import { clUsdcPerCadd } from '../src/metrics/peg.ts';
import { mulDecimals } from '../src/units.ts';

// sqrtPriceX96 read from Base pool 0xd890...ecad6 on 2026-11-10 (CADD token0, 18 dec; USDC token1, 6 dec).
const REAL_SQRT = 66525812726945532008313n;

test('CL price matches an independent floating-point computation', () => {
  const exact = clUsdcPerCadd(REAL_SQRT, 0, 18, 6);
  const approx = (Number(REAL_SQRT) / 2 ** 96) ** 2 * 1e12;
  assert.ok(Math.abs(Number(exact) - approx) < 1e-12, `${exact} vs ${approx}`);
  assert.match(exact, /^0\.7050/);
});

test('CL price is the same whichever side CADD is on', () => {
  // Same pool with tokens swapped: sqrt(1/p) in Q96 terms, adjusted for decimals.
  // Build it from the price directly: p' = 1/p in USDC-per-CADD raw units.
  const q96 = 1n << 96n;
  const swapped = (q96 * q96) / REAL_SQRT; // sqrt of inverse raw price
  const a = clUsdcPerCadd(REAL_SQRT, 0, 18, 6);
  const b = clUsdcPerCadd(swapped, 1, 18, 6);
  assert.ok(Math.abs(Number(a) - Number(b)) < 1e-12, `${a} vs ${b}`);
});

test('implied CAD per CADD = USDC price x USD/CAD, truncated', () => {
  assert.equal(mulDecimals('0.705052099766230415', '1.4123'), '0.995745080499847215');
  // The CAD/USD lead: 0.717 USD with a 1.3947 rate is about par, not a depeg.
  assert.equal(mulDecimals('0.717', '1.3947'), '0.9999999');
});

const valet = (obs: [string, string][]): ValetResponse => ({
  seriesDetail: { FXUSDCAD: { description: 'Daily average exchange rate of the US dollar in Canadian dollars.' } },
  observations: obs.map(([d, v]) => ({ d, FXUSDCAD: { v } })),
});

test('BoC: picks same-day observation when published', () => {
  const o = pickObservation(valet([['2026-11-09', '1.4123'], ['2026-11-10', '1.4100']]), '2026-11-10', 'u');
  assert.equal(o.observationDate, '2026-11-10');
  assert.equal(o.usdcad, '1.4100');
  assert.equal(o.sameDayAsSnapshot, true);
});

test('BoC: weekend falls back to Friday and flags it', () => {
  const o = pickObservation(valet([['2026-11-05', '1.3989'], ['2026-11-06', '1.4113']]), '2026-11-08', 'u');
  assert.equal(o.observationDate, '2026-11-06');
  assert.equal(o.sameDayAsSnapshot, false);
});

test('BoC: ignores future dates, blanks, and rejects stale or implausible data', () => {
  const o = pickObservation(valet([['2026-11-09', '1.4123'], ['2026-11-10', ''], ['2026-11-11', '1.5']]), '2026-11-10', 'u');
  assert.equal(o.observationDate, '2026-11-09');
  assert.throws(() => pickObservation(valet([['2026-10-01', '1.39']]), '2026-11-10', 'u'), /older than/);
  assert.throws(() => pickObservation(valet([['2026-11-10', '0.72']]), '2026-11-10', 'u'), /implausible/);
  assert.throws(() => pickObservation(valet([['2026-11-10', '1.4e0']]), '2026-11-10', 'u'));
  assert.throws(() => pickObservation({}, '2026-11-10', 'u'), /no FXUSDCAD/);
});

test('addDays crosses month boundaries in UTC', () => {
  assert.equal(addDays('2026-11-01', -1), '2026-10-31');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('BoC: the 2026 Christmas closure (Dec 25 to 28) stays inside the age limit', () => {
  // Dec 29 is read before that day's rate is published, so Dec 24 is the newest rate: exactly maxAgeDays old.
  const o = pickObservation(valet([['2026-12-24', '1.4377']]), '2026-12-29', 'u');
  assert.equal(o.observationDate, '2026-12-24');
});
