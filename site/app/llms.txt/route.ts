import { latest, REPO_URL } from '@/lib/data';
import { siteUrl } from '@/lib/site';

export const dynamic = 'force-static';

export function GET() {
  const s = latest();
  const url = siteUrl();
  const body = `# CADD Watch

> Independent daily record of CADD, the CAD-backed stablecoin issued by Tetra Trust Company via CAD Digital Inc. Supply on every chain, the peg in CAD terms and pool liquidity are read on-chain and cross-checked against a second RPC when one responds (single-source readings are flagged). Public tracker figures are stored beside them as reported.

Latest snapshot: ${s.date}, total supply ${s.supply.total.value} CADD.

## Pages
- [Dashboard](${url}/): current supply, peg, liquidity, tracker comparison, method
- [Daily snapshot pages](${url}/snapshot/${s.date}): one citable page per day, /snapshot/YYYY-MM-DD

## Data (JSON and CSV, CC BY 4.0)
- [Latest snapshot](${url}/data/latest.json)
- [Daily history JSON](${url}/data/history.json)
- [Daily history CSV](${url}/data/history.csv)
- Any day: ${url}/data/snapshots/YYYY-MM-DD.json

Days with no validated snapshot are absent from every file; they are never interpolated. Exact decimals are in the CSV and the daily files.

## Source
- [Collector and data repository](${REPO_URL})
`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
