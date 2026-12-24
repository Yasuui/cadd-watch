import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Snapshot } from '../src/schema.ts';
import { auditSnapshot } from '../src/verify.ts';

const fixture = (): Snapshot => JSON.parse(readFileSync(new URL('./fixtures/sample-snapshot.json', import.meta.url), 'utf8'));
const audit = (s: Snapshot) => auditSnapshot(s, s.date, s.validation.previousSnapshot);

test('audit accepts a real snapshot', () => {
  assert.deepEqual(audit(fixture()), []);
});

test('audit catches every kind of tampering it claims to', () => {
  const cases: [RegExp, (s: Snapshot) => void][] = [
    [/total supply/, (s) => { s.supply.total.value = '1'; }],
    [/ethereum supply/, (s) => { s.supply.chains.find((c) => c.chain === 'ethereum')!.value = '1'; }],
    [/Base implied CAD/, (s) => { s.peg.primary.impliedCadPerCadd = '1'; }],
    [/Base USDC price/, (s) => { s.peg.primary.sqrtPriceX96 = '1'; }],
    [/CADD held/, (s) => { s.liquidity.pools[0]!.caddHeld.value = '1'; }],
    [/USDC held/, (s) => { s.liquidity.pools.find((p) => p.quoteHeld.symbol === 'USDC')!.quoteHeld.value = '1'; }],
    [/Ethereum USDC price/, (s) => { s.peg.secondary.quoteOutUsdc = '1'; }],
    [/Ethereum USDC price/, (s) => { s.peg.secondary.quoteInCadd = '0'; }],
    [/collectedAt day/, (s) => { s.collectedAt = '2020-01-01T00:00:00.000Z'; }],
    [/blocking check/, (s) => { s.validation.checks.push({ name: 'x', passed: false, blocking: true, detail: '' }); }],
  ];
  for (const [want, mutate] of cases) {
    const s = fixture();
    mutate(s);
    assert.match(audit(s).join('\n'), want);
  }
  assert.match(auditSnapshot(fixture(), fixture().date, '2020-01-01').join(), /previousSnapshot/);
});
