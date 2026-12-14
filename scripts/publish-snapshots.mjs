import { readdir, readFile, writeFile } from 'node:fs/promises';
import { snapshotSchema } from '../src/schema.ts';

const snapshotDir = new URL('../data/snapshots/', import.meta.url);
const endpoint = 'https://cadd-watch.yonis-d.chatgpt.site/api/publish';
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

// Logs the public identity claims GitHub put in the token, never the token itself, so a
// rejection can be compared with the repository, workflow and branch the Site trusts.
const identityClaims = ['iss', 'aud', 'sub', 'repository', 'repository_id', 'repository_owner', 'repository_owner_id', 'ref', 'workflow', 'workflow_ref', 'job_workflow_ref', 'event_name', 'environment'];
function logIdentity(token) {
  const part = token.split('.')[1];
  if (!part) return console.log('GitHub OIDC token has no readable claims');
  let claims;
  try { claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')); } catch { return console.log('GitHub OIDC token claims could not be decoded'); }
  console.log('GitHub OIDC identity sent to the Site:');
  for (const key of identityClaims) if (key in claims) console.log('  ' + key + ': ' + JSON.stringify(claims[key]));
}

async function publish() {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: tokenUrl, ACTIONS_ID_TOKEN_REQUEST_TOKEN: tokenRequest } = process.env;
  if (!tokenUrl || !tokenRequest) throw new Error('GitHub Actions OIDC credentials are missing');
  const url = new URL(tokenUrl);
  if (url.protocol !== 'https:') throw new Error('GitHub OIDC requires HTTPS');
  url.searchParams.set('audience', audience);
  const issued = await fetch(url, { headers: { Authorization: 'Bearer ' + tokenRequest }, redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!issued.ok) throw new Error('GitHub OIDC request failed: ' + issued.status);
  const { value: token } = await issued.json();
  if (typeof token !== 'string' || !token) throw new Error('GitHub OIDC returned an invalid token');
  logIdentity(token);
  const accepted = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (accepted.status !== 204) {
    const reason = (await accepted.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 300);
    const via = ['server', 'cf-ray', 'content-type', 'www-authenticate'].map(h => accepted.headers.get(h) ? h + '=' + accepted.headers.get(h) : '').filter(Boolean).join(', ');
    throw new Error('Public archive rejected the update: ' + accepted.status + (reason ? ' (' + reason + ')' : ' (empty body)') + (via ? ' [' + via + ']' : ''));
  }
  console.log('Public archive confirmed through ' + snapshots.at(-1).date);
}

const [mode, filename] = process.argv.slice(2);
if (mode === '--export' && filename) await writeFile(filename, body + '\n');
else if (mode === undefined) await publish();
else throw new Error('Usage: node scripts/publish-snapshots.mjs [--export <path>]');
