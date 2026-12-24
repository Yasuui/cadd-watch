import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Snapshot, snapshotSchema } from '../src/schema.ts';
import { listSnapshotDates, previousSnapshot, SnapshotExistsError, writeSnapshotExclusive } from '../src/store.ts';
import { blockingFailures, type Draft, runChecks, supplyJump } from '../src/validate.ts';

const fixture = (): Snapshot => JSON.parse(readFileSync(new URL('./fixtures/sample-snapshot.json', import.meta.url), 'utf8'));
const draftOf = (s: Snapshot): Draft => {
  const { validation: _v, ...d } = s;
  return d;
};

test('fixture (a real dry-run output) passes the schema', () => {
  assert.doesNotThrow(() => snapshotSchema.parse(fixture()));
});

test('schema rejects implausible or malformed values', () => {
  const cases: [string, (s: Snapshot) => void][] = [
    ['negative supply', (s) => { s.supply.chains[0]!.value = '-1'; }],
    ['float raw', (s) => { s.supply.chains[0]!.raw = '1.5'; }],
    ['missing chain', (s) => { s.supply.chains.pop(); }],
    ['keyed RPC URL', (s) => { s.supply.chains[0]!.sources[0]!.rpcHost = 'rpc.example.com/v2/SECRET'; }],
    ['unknown field', (s) => { (s as unknown as Record<string, unknown>).extra = 1; }],
    ['bad block hash', (s) => { const a = s.supply.chains[0]!.anchor; if (a.kind === 'evm-block') a.hash = '0x1234'; }],
    ['scientific notation', (s) => { s.peg.fx.usdcad = '1.4e0'; }],
  ];
  for (const [name, mutate] of cases) {
    const s = fixture();
    mutate(s);
    assert.throws(() => snapshotSchema.parse(s), `schema accepted: ${name}`);
  }
});

test('writeSnapshotExclusive refuses to overwrite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cadd-watch-'));
  try {
    const s = fixture();
    const path = writeSnapshotExclusive(dir, s);
    const before = readFileSync(path, 'utf8');
    const changed = fixture();
    changed.supply.total.value = '1';
    assert.throws(() => writeSnapshotExclusive(dir, changed), SnapshotExistsError);
    assert.equal(readFileSync(path, 'utf8'), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('previousSnapshot picks the latest strictly earlier date and ignores other files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cadd-watch-'));
  try {
    for (const d of ['2026-11-08', '2026-11-09']) {
      const s = fixture();
      s.date = d;
      writeSnapshotExclusive(dir, s);
    }
    writeFileSync(join(dir, 'notes.txt'), 'x');
    assert.deepEqual(listSnapshotDates(dir), ['2026-11-08', '2026-11-09']);
    assert.equal(previousSnapshot(dir, '2026-11-10')?.date, '2026-11-09');
    assert.equal(previousSnapshot(dir, '2026-11-09')?.date, '2026-11-08');
    assert.equal(previousSnapshot(dir, '2026-11-08'), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('supplyJump needs both relative and absolute breach', () => {
  assert.equal(supplyJump('99', '199'), null); // +100% but tiny
  assert.equal(supplyJump('3343939.30615', '3443939.30615'), null); // +100k, +3%
  assert.match(supplyJump('1000000', '1600000') ?? '', /more than 50%/);
  assert.match(supplyJump('1600000', '700000') ?? '', /more than 50%/);
  assert.match(supplyJump('0', '200000') ?? '', /changed/);
});

test('runChecks: baseline passes; jump, peg-band and sum errors block', () => {
  const s = fixture();
  const base = runChecks(draftOf(s), null, null);
  assert.deepEqual(blockingFailures(base), []);

  const prev = fixture();
  prev.date = '2026-11-09';
  const jumped = fixture();
  jumped.supply.chains[0]!.value = '9635037.58';
  jumped.supply.chains[0]!.raw = '9635037580000000000000000';
  jumped.supply.total.value = '11343939.30615';
  const j = blockingFailures(runChecks(draftOf(jumped), prev, null)).map((c) => c.name);
  assert.ok(j.includes('supply-jump'));
  const overridden = runChecks(draftOf(jumped), prev, 'issuer mint announced');
  assert.ok(!blockingFailures(overridden).some((c) => c.name === 'supply-jump'));

  const depeg = fixture();
  depeg.peg.primary.impliedCadPerCadd = '0.85';
  assert.ok(blockingFailures(runChecks(draftOf(depeg), null, null)).some((c) => c.name === 'peg-band-primary'));

  const badSum = fixture();
  badSum.supply.total.value = '1';
  assert.ok(blockingFailures(runChecks(draftOf(badSum), null, null)).some((c) => c.name === 'supply-total-is-sum'));

  const stale = fixture();
  stale.collectedAt = new Date(Date.parse(stale.collectedAt) + 3600_000).toISOString();
  assert.ok(blockingFailures(runChecks(draftOf(stale), null, null)).some((c) => c.name === 'anchor-freshness'));
});

test('runChecks: a cross-checked move between chains warns; a single-source one or a total jump blocks', () => {
  // Dec 4 -> Dec 14 2026: supply moved from Base to Tempo while the total rose about 10%.
  const setChain = (s: Snapshot, chain: string, value: string, decimals: number) => {
    const c = s.supply.chains.find((x) => x.chain === chain)!;
    const [whole, frac = ''] = value.split('.');
    c.value = value;
    c.decimals = decimals;
    c.raw = (BigInt(whole!) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0')).toString();
  };
  const prev = fixture();
  prev.date = '2026-12-04';
  setChain(prev, 'ethereum', '1746038.1', 18);
  setChain(prev, 'base', '16180205.03', 18);
  setChain(prev, 'tempo', '6921202.97', 6);
  setChain(prev, 'solana', '82998.023043', 6);
  prev.supply.total.value = '24930445.123043';

  const moved = fixture();
  setChain(moved, 'ethereum', '942038.1', 18);
  setChain(moved, 'base', '2863125.03', 18);
  setChain(moved, 'tempo', '23659873.48', 6);
  setChain(moved, 'solana', '82998.023043', 6);
  moved.supply.total.value = '27548035.633043';

  const checks = runChecks(draftOf(moved), prev, null);
  assert.deepEqual(blockingFailures(checks), []);
  const shift = checks.find((c) => c.name === 'supply-chain-shift');
  assert.ok(shift && !shift.passed && !shift.blocking);
  assert.match(shift.detail, /base changed/);
  assert.match(shift.detail, /tempo changed/);

  const singleSource = structuredClone(moved);
  singleSource.supply.chains.find((c) => c.chain === 'base')!.crossChecked = false;
  const ss = blockingFailures(runChecks(draftOf(singleSource), prev, null)).find((c) => c.name === 'supply-jump');
  assert.ok(ss);
  assert.match(ss.detail, /base .*single-source read/);
});

test('raw/value mismatch blocks (decimals handling)', () => {
  const s = fixture();
  s.supply.chains[0]!.raw = '1635037580000000000'; // wrong by 10^6
  assert.ok(blockingFailures(runChecks(draftOf(s), null, null)).some((c) => c.name === 'supply-raw-matches-value'));
});

test('a single-source peg reading is reported, and older snapshots without the field still pass', () => {
  const check = (s: Snapshot) => runChecks(draftOf(s), null, null).find((c) => c.name === 'rpc-cross-check')!;
  assert.equal(check(fixture()).passed, true);
  const s = fixture();
  s.peg.secondary.crossChecked = false;
  assert.doesNotThrow(() => snapshotSchema.parse(s));
  assert.equal(check(s).passed, false);
  assert.match(check(s).detail, /peg\.secondary/);
});
