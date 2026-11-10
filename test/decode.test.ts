import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base58Decode, base58Encode } from '../src/base58.ts';
import { solanaExtensionCheck } from '../src/metrics/supply.ts';
import { decodeAddress, decodeString, decodeUint, padWord } from '../src/rpc/evm.ts';
import { parseWhirlpool } from '../src/rpc/solana.ts';
import { extractDefillamaAsset, extractDefillamaList, extractDia } from '../src/trackers/trackers.ts';

test('decodeUint reads a 32-byte word (Phase 0 Ethereum totalSupply)', () => {
  const hex = '0x' + (1635037580000000000000000n).toString(16).padStart(64, '0');
  assert.equal(decodeUint(hex), 1635037580000000000000000n);
  assert.equal(decodeUint('0x' + '0'.repeat(63) + '6'), 6n);
  assert.throws(() => decodeUint('0x'), /multiple of 32/);
  assert.throws(() => decodeUint('0x1234'), /multiple of 32/);
});

test('decodeAddress rejects non-address words', () => {
  assert.equal(decodeAddress('0x' + padWord('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913')), '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
  assert.throws(() => decodeAddress('0x' + 'f'.repeat(64)), /not an address/);
});

test('decodeString handles ABI dynamic strings and bytes32', () => {
  const s = Buffer.from('CADD').toString('hex');
  const dyn = '0x' + padWord(32n) + padWord(4n) + s.padEnd(64, '0');
  assert.equal(decodeString(dyn), 'CADD');
  assert.equal(decodeString('0x' + s.padEnd(64, '0')), 'CADD');
});

test('padWord validates input', () => {
  assert.equal(padWord(1n), '0'.repeat(63) + '1');
  assert.throws(() => padWord('0xzz'));
  assert.throws(() => padWord('0x' + '1'.repeat(65)));
});

test('base58 round-trips Solana keys, including leading-zero keys', () => {
  for (const k of ['Az9eyxEaiZD9AX4j5nP19Cm79eyfNriTuddMSQmLNEBm', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', '11111111111111111111111111111111']) {
    const bytes = base58Decode(k);
    assert.equal(bytes.length, 32);
    assert.equal(base58Encode(bytes), k);
  }
  assert.throws(() => base58Decode('0OIl'), /invalid base58/);
});

test('parseWhirlpool reads mints and vaults at the documented offsets', () => {
  const buf = new Uint8Array(653);
  const put = (o: number, key: string) => buf.set(base58Decode(key), o);
  put(101, 'Az9eyxEaiZD9AX4j5nP19Cm79eyfNriTuddMSQmLNEBm');
  put(133, 'So11111111111111111111111111111111111111112');
  put(181, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  put(213, 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
  buf[65] = 0x01; buf[66] = 0x02; // sqrt_price little-endian = 0x0201
  const wp = parseWhirlpool(buf);
  assert.equal(wp.mintA, 'Az9eyxEaiZD9AX4j5nP19Cm79eyfNriTuddMSQmLNEBm');
  assert.equal(wp.vaultA, 'So11111111111111111111111111111111111111112');
  assert.equal(wp.mintB, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  assert.equal(wp.vaultB, 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
  assert.equal(wp.sqrtPrice, 0x0201n);
  assert.throws(() => parseWhirlpool(new Uint8Array(100)), /too short/);
});

test('Solana extension check flags anything that breaks raw == displayed supply', () => {
  const ok = solanaExtensionCheck([
    { extension: 'interestBearingConfig', state: { currentRate: 0 } },
    { extension: 'transferFeeConfig', state: { newerTransferFee: { transferFeeBasisPoints: 0 } } },
    { extension: 'pausableConfig', state: { paused: false } },
  ]);
  assert.deepEqual(ok, { interestRate: 0, transferFeeBps: 0, paused: false, problems: [] });
  const bad = solanaExtensionCheck([{ extension: 'interestBearingConfig', state: { currentRate: 325 } }]);
  assert.equal(bad.problems.length, 1);
});

test('tracker extractors keep values as reported and validate identity', () => {
  assert.deepEqual(extractDefillamaAsset({ currentChainBalances: { Ethereum: { peggedCAD: 1635037.58 }, Base: { peggedCAD: 1625802.59 } } }), {
    'currentChainBalances.Ethereum.peggedCAD': 1635037.58,
    'currentChainBalances.Base.peggedCAD': 1625802.59,
    chainCount: 2,
  });
  assert.throws(() => extractDefillamaAsset({}), /currentChainBalances/);
  const list = { peggedAssets: [{ id: '387', symbol: 'CADD', circulating: { peggedCAD: 2309025.88 }, price: 0.708, chains: ['Ethereum', 'Base'] }] };
  assert.equal(extractDefillamaList(list, '387').chains, 'Ethereum,Base');
  assert.throws(() => extractDefillamaList({ peggedAssets: [{ id: '387', symbol: 'QCAD' }] }, '387'), /symbol/);
  assert.equal(extractDia({ Supply: 3313639.30615, Asset: { Symbol: 'CADD' } }).Supply, 3313639.30615);
  assert.throws(() => extractDia({ Asset: { Symbol: 'X' } }));
});
