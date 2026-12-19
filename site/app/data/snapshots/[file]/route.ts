import { getSnapshot, loadSnapshots } from '@/lib/data';

export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams() {
  return loadSnapshots().map((s) => ({ file: `${s.date}.json` }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const s = getSnapshot(file.replace(/\.json$/, ''));
  return s ? Response.json(s) : Response.json({ error: 'not found' }, { status: 404 });
}
