import { num } from '@/lib/data';
import { historyRows } from '@/lib/history';

export const dynamic = 'force-static';

export function GET() {
  return Response.json({
    source: 'CADD Watch (https://github.com/Yasuui/cadd-watch). Supply values in CADD; peg values in CAD per CADD. Values here are JSON numbers; history.csv and the daily snapshots carry the exact decimals.',
    license: 'CC BY 4.0',
    rows: historyRows().map(({ date, ...values }) => ({
      date,
      ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v == null ? null : num(v)])),
    })),
  });
}
