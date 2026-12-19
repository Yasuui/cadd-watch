import { readdir, readFile, writeFile } from 'node:fs/promises';
import { snapshotSchema } from '../src/schema.ts';

const snapshotDir = new URL('../data/snapshots/', import.meta.url);
const endpoint = process.env.CADD_PUBLISH_ENDPOINT;
const audience = 'cadd-watch-public-snapshots';
const files = (await readdir(snapshotDir)).filter(file => /^\d{4}-\d{2}-\d{2}\.json$/.test(file)).sort();
if (!files.length) throw new Error('No committed snapshots to publish');

const snapshots = [];
for (const file of files) {
  const s = snapshotSchema.parse(JSON.parse(await readFile(new URL(file, snapshotDir), 'utf8')));
  if (file !== s.date + '.json' || s.validation.checks.some(check => check.blocking && !check.passed)) {
    throw new Error('Refusing to publish invalid snapshot ' + file);
  }
  snapshots.push({
    date: s.date,
    collectedAt: s.collectedAt,
    total: s.supply.total.value,
    chains: s.supply.chains.map(c => ({ id: c.chain, value: c.value })),
    peg: { base: s.peg.primary.impliedCadPerCadd, ethereum: s.peg.secondary.impliedCadPerCadd, fx: s.peg.fx.usdcad, fxDate: s.peg.fx.observationDate },
    pools: s.liquidity.pools.map(p => ({ chain: p.chain, name: p.label.replace(/ \(factory [^)]*\)$/, ''), cadd: p.caddHeld.value, quote: p.quoteHeld.value, quoteSymbol: p.quoteHeld.symbol })),
  });
}
const body = JSON.stringify({ snapshots });

async function publish() {
  if (!endpoint) throw new Error('CADD_PUBLISH_ENDPOINT is not set');
  if (new URL(endpoint).protocol !== 'https:') throw new Error('CADD_PUBLISH_ENDPOINT must use HTTPS');
  const { ACTIONS_ID_TOKEN_REQUEST_URL: tokenUrl, ACTIONS_ID_TOKEN_REQUEST_TOKEN: tokenRequest } = process.env;
  if (!tokenUrl || !tokenRequest) throw new Error('GitHub Actions OIDC credentials are missing');
  const url = new URL(tokenUrl);
  if (url.protocol !== 'https:') throw new Error('GitHub OIDC requires HTTPS');
  url.searchParams.set('audience', audience);
  const issued = await fetch(url, { headers: { Authorization: 'Bearer ' + tokenRequest }, redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!issued.ok) throw new Error('GitHub OIDC request failed: ' + issued.status);
  const { value: token } = await issued.json();
  if (typeof token !== 'string' || !token) throw new Error('GitHub OIDC returned an invalid token');
  const accepted = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (accepted.status !== 204) {
    const reason = (await accepted.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 300);
    throw new Error('Public archive rejected the update: ' + accepted.status + (reason ? ' (' + reason + ')' : ''));
  }
  console.log('Public archive confirmed through ' + snapshots.at(-1).date);
}

const [mode, filename] = process.argv.slice(2);
if (mode === '--export' && filename) await writeFile(filename, body + '\n');
else if (mode === undefined) await publish();
else throw new Error('Usage: node scripts/publish-snapshots.mjs [--export <path>]');
