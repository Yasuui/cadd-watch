import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareDecimals, divDecimals, formatUnits, mulDecimals, parseUnits, sqrtPriceX96ToPrice, sumDecimals, toFixedDisplay } from '../src/units.ts';

test('formatUnits handles 0, 6 and 18 decimals exactly', () => {
  assert.equal(formatUnits(99000000n, 6), '99');
  assert.equal(formatUnits(82999136150n, 6), '82999.13615');
  assert.equal(formatUnits(1635037580000000000000000n, 18), '1635037.58');
  assert.equal(formatUnits(1n, 18), '0.000000000000000001');
  assert.equal(formatUnits(0n, 18), '0');
  assert.equal(formatUnits(42n, 0), '42');
});

test('parseUnits round-trips and refuses precision loss', () => {
  for (const [v, d] of [['1635037.58', 18], ['82999.13615', 6], ['0.000001', 6], ['7', 0]] as const) {
    assert.equal(formatUnits(parseUnits(v, d), d), v);
  }
  assert.equal(parseUnits('1.50', 1), 15n); // trailing zeros are not precision
  assert.throws(() => parseUnits('0.0000001', 6), /more than 6/);
  assert.throws(() => parseUnits('-1', 6), /non-negative/);
  assert.throws(() => parseUnits('1e6', 6));
  assert.throws(() => parseUnits('', 6));
});

test('sumDecimals is exact across mixed precisions (Phase 0 total)', () => {
  assert.equal(sumDecimals(['1635037.58', '1625802.59', '99', '82999.13615', '1']), '3343939.30615');
  assert.equal(sumDecimals(['0.1', '0.2']), '0.3');
});

test('mul/div truncate, never round up', () => {
  assert.equal(mulDecimals('0.70849791', '1.4113'), '0.999903100383');
  assert.equal(divDecimals('2', '3'), '0.666666666666666666');
  assert.throws(() => divDecimals('1', '0'), /division by zero/);
});

test('compareDecimals', () => {
  assert.equal(compareDecimals('0.9', '0.90'), 0);
  assert.equal(compareDecimals('1.1000000001', '1.10'), 1);
  assert.equal(compareDecimals('0.89', '0.90'), -1);
});

test('toFixedDisplay rounds half-up for display only', () => {
  assert.equal(toFixedDisplay('0.99995', 4), '1.0000');
  assert.equal(toFixedDisplay('0.99994', 4), '0.9999');
  assert.equal(toFixedDisplay('1635037.58', 0), '1635038');
});

test('sqrtPriceX96ToPrice: identity and decimal shifts', () => {
  const q96 = 1n << 96n;
  assert.equal(sqrtPriceX96ToPrice(q96, 6, 6), '1');
  assert.equal(sqrtPriceX96ToPrice(q96, 18, 6), '1000000000000');
  assert.equal(sqrtPriceX96ToPrice(q96, 6, 18), '0.000000000001');
  assert.equal(sqrtPriceX96ToPrice(2n * q96, 6, 6), '4');
  assert.throws(() => sqrtPriceX96ToPrice(0n, 18, 6));
});
