import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { findGaps } from '../src/backfill.ts';
import { reconstructedSchema } from '../src/backfill/schema.ts';
import { netMintDelta, slotAtOrBefore, supplyAtSlot, verifyHistory, type SupplyHistory } from '../src/backfill/solanaHistory.ts';
import { reconstructedChecks, type ReconstructedDraft } from '../src/backfill/validate.ts';
import { blockAtOrBefore } from '../src/rpc/evm.ts';
import type { Snapshot } from '../src/schema.ts';
import { blockingFailures } from '../src/validate.ts';

const MINT = 'Az9eyxEaiZD9AX4j5nP19Cm79eyfNriTuddMSQmLNEBm';
const bal = (amount: string, mint = MINT, accountIndex = 1) => ({ mint, accountIndex, uiTokenAmount: { amount } });

test('findGaps: missing days between recorded snapshots, minus reconstructed ones', () => {
  const recorded = ['2026-11-16', '2026-11-17', '2026-11-21', '2026-12-01'];
  const gaps = findGaps(recorded, ['2026-11-19']);
  assert.deepEqual(gaps, [
    { before: '2026-11-17', after: '2026-11-21', days: ['2026-11-18', '2026-11-20'] },
    { before: '2026-11-21', after: '2026-12-01', days: ['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'] },
  ]);
  assert.deepEqual(findGaps(['2026-11-16', '2026-11-17'], []), []);
});

test('netMintDelta: transfers net to zero, mints and burns do not, other mints ignored, failed txs ignored', () => {
  assert.equal(netMintDelta({ err: null, preTokenBalances: [bal('100', MINT, 1), bal('0', MINT, 2)], postTokenBalances: [bal('40', MINT, 1), bal('60', MINT, 2)] }, MINT), 0n);
  assert.equal(netMintDelta({ err: null, preTokenBalances: [], postTokenBalances: [bal('500')] }, MINT), 500n);
  assert.equal(netMintDelta({ err: null, preTokenBalances: [bal('500')], postTokenBalances: [bal('200')] }, MINT), -300n);
  assert.equal(netMintDelta({ err: null, preTokenBalances: [bal('1', 'OtherMint')], postTokenBalances: [bal('999', 'OtherMint')] }, MINT), 0n);
  assert.equal(netMintDelta({ err: { InstructionError: [0, 'Custom'] }, preTokenBalances: [], postTokenBalances: [bal('500')] }, MINT), 0n);
});

test('Solana replay must reconcile exactly, and supply is read only inside the proven range', () => {
  const events = [{ slot: 120, signature: 'a', delta: 50n }, { slot: 150, signature: 'b', delta: -20n }];
  assert.doesNotThrow(() => verifyHistory(1000n, 1030n, events));
  assert.throws(() => verifyHistory(1000n, 1031n, events), /does not reconcile/);
  const h: SupplyHistory = { fromSlot: 100, toSlot: 200, fromRaw: 1000n, toRaw: 1030n, transactionsChecked: 9, events, signatureSetCrossChecked: true, sources: [] };
  assert.equal(supplyAtSlot(h, 100), 1000n);
  assert.equal(supplyAtSlot(h, 120), 1050n);
  assert.equal(supplyAtSlot(h, 149), 1050n);
  assert.equal(supplyAtSlot(h, 200), 1030n);
  assert.throws(() => supplyAtSlot(h, 99), /outside proven range/);
  assert.throws(() => supplyAtSlot(h, 201), /outside proven range/);
});

test('blockAtOrBefore: last block at or before the target, never after', async () => {
  // block n has timestamp 1000 + 2n, i.e. 2-second blocks
  const read = async (n: bigint) => ({ timestamp: 1000 + Number(n) * 2 });
  assert.equal(await blockAtOrBefore(read, 10_000n, 1000 + 2 * 4321), 4321n);
  assert.equal(await blockAtOrBefore(read, 10_000n, 1000 + 2 * 4321 + 1), 4321n);
  await assert.rejects(blockAtOrBefore(read, 10_000n, 999), /before genesis/);
  await assert.rejects(blockAtOrBefore(read, 10_000n, 1000 + 2 * 10_000), /not before the chain head/);
});

/** A reconstructed draft built from the real dry-run fixture, with the target set just after its anchors. */
function draftFromFixture(): ReconstructedDraft {
  const s: Snapshot = JSON.parse(readFileSync(new URL('./fixtures/sample-snapshot.json', import.meta.url), 'utf8'));
  const times = [
    ...s.supply.chains.map((c) => (c.anchor.kind === 'evm-block' ? c.anchor.timestamp : c.anchor.blockTime)),
    ...s.liquidity.pools.map((p) => (p.anchor.kind === 'evm-block' ? p.anchor.timestamp : p.anchor.blockTime)),
    s.peg.primary.anchor.kind === 'evm-block' ? s.peg.primary.anchor.timestamp : s.peg.primary.anchor.blockTime,
    s.peg.secondary.anchor.kind === 'evm-block' ? s.peg.secondary.anchor.timestamp : s.peg.secondary.anchor.blockTime,
  ].map(Date.parse);
  const targetTime = new Date(Math.max(...times) + 1000).toISOString();
  return {
    schemaVersion: 1, kind: 'reconstructed', date: s.date, targetTime, reconstructedAt: s.collectedAt, collector: s.collector, asset: s.asset,
    reconstruction: { reason: 'test reason text', method: 'test method text', bracket: { before: '2026-11-09', after: '2026-11-11' }, notCaptured: ['issuer report'] },
    supply: s.supply, liquidity: s.liquidity, peg: s.peg, notes: [],
  };
}

test('reconstructed checks: a clean draft passes and validates against the schema', () => {
  const d = draftFromFixture();
  const checks = reconstructedChecks(d, null);
  assert.deepEqual(blockingFailures(checks).map((c) => c.name), []);
  assert.doesNotThrow(() => reconstructedSchema.parse({ ...d, validation: { checks } }));
});

test('reconstructed checks: anchors after the target or a single-source supply value block the day', () => {
  const late = draftFromFixture();
  late.targetTime = new Date(Date.parse(late.targetTime) - 60_000).toISOString();
  assert.ok(blockingFailures(reconstructedChecks(late, null)).some((c) => c.name === 'anchor-at-target'));

  const early = draftFromFixture();
  early.targetTime = new Date(Date.parse(early.targetTime) + 3 * 3600_000).toISOString();
  assert.ok(blockingFailures(reconstructedChecks(early, null)).some((c) => c.name === 'anchor-at-target'));

  const single = draftFromFixture();
  single.supply.chains[1]!.crossChecked = false;
  assert.ok(blockingFailures(reconstructedChecks(single, null)).some((c) => c.name === 'supply-cross-check'));
});

test('reconstructed checks: a large total move is recorded as a warning, not a block', () => {
  const d = draftFromFixture();
  const checks = reconstructedChecks(d, { date: '2026-11-09', value: '1.0' });
  const move = checks.find((c) => c.name === 'supply-move');
  assert.equal(move?.passed, false);
  assert.equal(move?.blocking, false);
});

test('reconstructed schema refuses to pass as a daily snapshot', () => {
  const d = draftFromFixture();
  const r = { ...d, validation: { checks: reconstructedChecks(d, null) } };
  assert.throws(() => reconstructedSchema.parse({ ...r, kind: 'daily' }));
  assert.throws(() => reconstructedSchema.parse({ ...r, reconstruction: { ...r.reconstruction, notCaptured: [] } }));
});

test('blockAtOrBefore: uneven block times still give the exact last block, in few reads', async () => {
  // slow blocks early, fast blocks later, and identical timestamps in a run
  const ts = (n: bigint) => (n < 5000n ? Number(n) * 12 : 60_000 + Number(n - 5000n) * 2 - (n >= 9000n && n < 9010n ? Number(n - 9000n) * 2 : 0));
  let reads = 0;
  const read = async (n: bigint) => { reads++; return { timestamp: ts(n) }; };
  for (const target of [11, 12, 59_999, 60_000, 60_001, 67_995, 68_000, 69_000]) {
    reads = 0;
    const got = await blockAtOrBefore(read, 20_000n, target);
    let want = 0n;
    for (let n = 0n; n <= 20_000n; n++) if (ts(n) <= target) want = n;
    assert.equal(got, want, `target ${target}`);
    assert.ok(reads <= 40, `target ${target} took ${reads} reads`);
  }
});

test('slotAtOrBefore: finds the last produced slot before the target, stepping over skipped slots', async () => {
  const time = (slot: number) => 1_000_000 + Math.floor(slot * 0.4);
  const skipped = (slot: number) => slot % 7 === 0;
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    calls++;
    const { params } = JSON.parse(init.body) as { params: [number] };
    const slot = params[0];
    const body = skipped(slot)
      ? { jsonrpc: '2.0', id: 1, error: { code: -32009, message: `Slot ${slot} was skipped` } }
      : { jsonrpc: '2.0', id: 1, result: time(slot) };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  try {
    const lo = { slot: 101, blockTime: time(101) };
    const hi = { slot: 900_001, blockTime: time(900_001) };
    for (const target of [time(101) + 5, time(450_000), time(899_000) + 0]) {
      calls = 0;
      const got = await slotAtOrBefore('https://rpc.test', target, lo, hi);
      assert.ok(got.blockTime <= target, 'never after the target');
      assert.ok(!skipped(got.slot), 'a produced slot');
      assert.ok(target - got.blockTime <= 1, `within a second of the target (got ${got.blockTime} for ${target})`);
      assert.ok(calls < 200, `took ${calls} calls`);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});
