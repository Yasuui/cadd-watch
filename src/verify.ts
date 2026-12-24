// Offline audit of every committed snapshot. Reads data/ only; no network, no writes.
// Recomputes each published number from the raw onchain integers stored beside it.
// Usage: node src/verify.ts
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays } from './fx/boc.ts';
import { clUsdcPerCadd } from './metrics/peg.ts';
import type { Snapshot } from './schema.ts';
import { listSnapshotDates, readSnapshot } from './store.ts';
import { divDecimals, formatUnits, mulDecimals } from './units.ts';
import { blockingFailures } from './validate.ts';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const snapshotsDir = join(repoRoot, 'data', 'snapshots');

/** Every way a snapshot's numbers, date or place in the sequence can be wrong. Empty when it is sound. */
export function auditSnapshot(s: Snapshot, fileDate: string, priorDate: string | null): string[] {
  const problems: string[] = [];
  const expect = (what: string, got: string | null, want: string | null) => {
    if (got !== want) problems.push(`${what} is ${got}, expected ${want}`);
  };
  expect('date', s.date, fileDate);
  expect('collectedAt day', s.collectedAt.slice(0, 10), s.date);
  // Each snapshot names the one before it, so a file slipped in or removed later breaks the chain.
  expect('previousSnapshot', s.validation.previousSnapshot, priorDate);

  let total = 0n;
  for (const c of s.supply.chains) {
    const raw = BigInt(c.raw);
    expect(`${c.chain} supply`, c.value, formatUnits(raw, c.decimals));
    total += raw * 10n ** BigInt(18 - c.decimals);
  }
  expect('total supply', s.supply.total.value, formatUnits(total, 18));

  for (const p of s.liquidity.pools) {
    expect(`${p.label} CADD held`, p.caddHeld.value, formatUnits(BigInt(p.caddHeld.raw), p.caddHeld.decimals));
    expect(`${p.label} ${p.quoteHeld.symbol} held`, p.quoteHeld.value, formatUnits(BigInt(p.quoteHeld.raw), p.quoteHeld.decimals));
  }

  // CADD is token0 in the Base pool, which verifyEvmPool() checks onchain at collection time.
  expect('Base USDC price', s.peg.primary.usdcPerCadd, clUsdcPerCadd(BigInt(s.peg.primary.sqrtPriceX96), 0, 18, 6));
  const { quoteInCadd, quoteOutUsdc } = s.peg.secondary;
  expect('Ethereum USDC price', s.peg.secondary.usdcPerCadd, Number(quoteInCadd) ? divDecimals(quoteOutUsdc, quoteInCadd) : null);
  for (const [name, p] of [['Base', s.peg.primary], ['Ethereum', s.peg.secondary]] as const) {
    expect(`${name} implied CAD`, p.impliedCadPerCadd, mulDecimals(p.usdcPerCadd, s.peg.fx.usdcad));
  }
  for (const c of blockingFailures(s.validation.checks)) problems.push(`failed blocking check ${c.name}`);
  return problems;
}

function auditArchive(s: Snapshot): string[] {
  const { archivedPath, sha256 } = s.issuerDisclosures.dailyReserveReport;
  if (!archivedPath) return [];
  const file = join(repoRoot, archivedPath);
  if (!existsSync(file)) return [`archived report ${archivedPath} is missing`];
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
  return actual === sha256 ? [] : [`archived report hash is ${actual}, expected ${sha256}`];
}

function main(): number {
  const dates = listSnapshotDates(snapshotsDir);
  let failed = 0;
  let prior: string | null = null;
  const missing: string[] = [];
  for (const date of dates) {
    const s = readSnapshot(snapshotsDir, date);
    const problems = [...auditSnapshot(s, date, prior), ...auditArchive(s)];
    for (const p of problems) console.error(`FAIL ${date}: ${p}`);
    if (problems.length) failed++;
    for (let d = prior && addDays(prior, 1); d && d < date; d = addDays(d, 1)) missing.push(d);
    prior = date;
  }
  console.log(`${dates.length - failed} of ${dates.length} snapshots verified, ${dates[0]} to ${prior}. ${missing.length} days have no snapshot.`);
  return failed || !dates.length ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main());
