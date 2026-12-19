import { historyRows } from '@/lib/history';

export const dynamic = 'force-static';

export function GET() {
  const rows = historyRows();
  const cols = Object.keys(rows[0] ?? {});
  const cell = (v: unknown) => (v == null ? '' : String(v));
  const body = [cols.join(','), ...rows.map((r) => cols.map((c) => cell((r as Record<string, unknown>)[c])).join(','))].join('\n');
  return new Response(`${body}\n`, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'inline; filename="cadd-watch-history.csv"' },
  });
}
