import { historyRows } from '@/lib/history';

export const dynamic = 'force-static';

export function GET() {
  return Response.json({
    source: 'CADD Watch (https://github.com/Yasuui/cadd-watch). Supply values in CADD; peg values in CAD per CADD.',
    license: 'CC BY 4.0',
    rows: historyRows(),
  });
}
