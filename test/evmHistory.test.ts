import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  logsInRange,
  mintBurnDelta,
  supplyAtBlock,
  toEvents,
  TRANSFER_TOPIC,
  verifyEvmHistory,
  ZERO_TOPIC,
  type EvmSupplyHistory,
  type RawLog,
} from '../src/backfill/evmHistory.ts';

const addr = (n: number) => '0x' + n.toString(16).padStart(64, '0');
const log = (block: number, from: string, to: string, value: bigint, tx = `0x${block.toString(16)}`, logIndex = '0x0'): RawLog => ({
  blockNumber: '0x' + block.toString(16),
  transactionHash: tx,
  logIndex,
  topics: [TRANSFER_TOPIC, from, to],
  data: '0x' + value.toString(16).padStart(64, '0'),
});

test('mintBurnDelta: mints add, burns subtract, transfers and other events are zero', () => {
  assert.equal(mintBurnDelta(log(1, ZERO_TOPIC, addr(1), 500n)), 500n);
  assert.equal(mintBurnDelta(log(1, addr(1), ZERO_TOPIC, 200n)), -200n);
  assert.equal(mintBurnDelta(log(1, addr(1), addr(2), 999n)), 0n);
  assert.equal(mintBurnDelta(log(1, ZERO_TOPIC, ZERO_TOPIC, 7n)), 0n);
  assert.equal(mintBurnDelta({ ...log(1, ZERO_TOPIC, addr(1), 5n), topics: ['0x' + 'ab'.repeat(32), ZERO_TOPIC, addr(1)] }), 0n);
  assert.throws(() => mintBurnDelta({ ...log(1, ZERO_TOPIC, addr(1), 5n), removed: true }), /removed/);
});

test('toEvents: de-duplicates a log returned by both queries and sorts by block', () => {
  const mint = log(20, ZERO_TOPIC, addr(1), 50n, '0xaa', '0x1');
  const burn = log(10, addr(1), ZERO_TOPIC, 30n, '0xbb', '0x0');
  const events = toEvents([mint, burn, { ...mint, transactionHash: '0xAA' }]);
  assert.deepEqual(events.map((e) => [e.block, e.delta]), [[10n, -30n], [20n, 50n]]);
});

test('EVM replay must reconcile exactly, and supply is read only inside the proven range', () => {
  const events = toEvents([log(120, ZERO_TOPIC, addr(1), 50n), log(150, addr(1), ZERO_TOPIC, 20n)]);
  assert.doesNotThrow(() => verifyEvmHistory('Ethereum', 1000n, 1030n, events));
  assert.throws(() => verifyEvmHistory('Ethereum', 1000n, 1031n, events), /does not reconcile/);
  const h: EvmSupplyHistory = { fromBlock: 100n, toBlock: 200n, fromRaw: 1000n, toRaw: 1030n, events, logsRpcHost: 'logs.example', requests: 2 };
  assert.equal(supplyAtBlock(h, 100n), 1000n);
  assert.equal(supplyAtBlock(h, 120n), 1050n);
  assert.equal(supplyAtBlock(h, 149n), 1050n);
  assert.equal(supplyAtBlock(h, 200n), 1030n);
  assert.throws(() => supplyAtBlock(h, 99n), /outside proven range/);
  assert.throws(() => supplyAtBlock(h, 201n), /outside proven range/);
});

test('logsInRange: covers (from, to] exactly, shrinking chunks when a range is refused', async () => {
  const ranges: [bigint, bigint][] = [];
  const getLogs = async (f: { fromBlock: string; toBlock: string }) => {
    const a = BigInt(f.fromBlock), b = BigInt(f.toBlock);
    if (b - a + 1n > 10_000n) throw new Error('range too large');
    ranges.push([a, b]);
    return a <= 70_000n && 70_000n <= b ? [log(70_000, ZERO_TOPIC, addr(1), 1n)] : [];
  };
  const budget = { requests: 0 };
  const logs = await logsInRange(getLogs, '0xtoken', [TRANSFER_TOPIC, ZERO_TOPIC], 999n, 100_000n, budget);
  assert.equal(logs.length, 1);
  assert.equal(ranges[0]?.[0], 1000n);
  assert.equal(ranges.at(-1)?.[1], 100_000n);
  for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i]?.[0], (ranges[i - 1]?.[1] ?? 0n) + 1n);
  await assert.rejects(logsInRange(async () => { throw new Error('nope'); }, '0xtoken', [], 0n, 10n, { requests: 0 }), /refused even/);
});
