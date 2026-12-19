import { latest, num, REPO_URL } from '@/lib/data';
import { siteUrl } from '@/lib/site';

export const dynamic = 'force-static';

export function GET() {
  const s = latest();
  const url = siteUrl();
  const body = `# CADD Watch

> Independent daily record of CADD, the CAD-backed stablecoin issued by Tetra Trust Company via CAD Digital Inc. Supply on every chain, the peg in CAD terms, pool liquidity and public-tracker accuracy, each read on-chain at a pinned block and cross-checked against a second RPC when one responds (single-source readings are flagged).

Latest snapshot: ${s.date}, total supply ${num(s.supply.total.value).toFixed(2)} CADD.

## Pages
- [Dashboard](${url}/): current supply, peg, liquidity, tracker comparison, method
- [Daily snapshot pages](${url}/snapshot/${s.date}): one citable page per day, /snapshot/YYYY-MM-DD

## Data (JSON and CSV, CC BY 4.0)
- [Latest snapshot](${url}/data/latest.json)
- [Daily history JSON](${url}/data/history.json)
- [Daily history CSV](${url}/data/history.csv)
- Any day: ${url}/data/snapshots/YYYY-MM-DD.json

## Source
- [Collector and data repository](${REPO_URL})
`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
