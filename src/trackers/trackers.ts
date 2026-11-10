import { TRACKERS } from '../config.ts';
import { getJson } from '../rpc/jsonrpc.ts';
import type { TrackerResult } from '../schema.ts';

// Third-party figures. Stored as reported (numbers as the API returned them), never mixed into onchain values.
// A failure here is recorded in the snapshot and does not block it.

type Values = NonNullable<TrackerResult['values']>;

async function capture(url: string, extract: (body: unknown) => Values, note?: string): Promise<TrackerResult> {
  const fetchedAt = new Date().toISOString();
  try {
    const values = extract(await getJson<unknown>(url));
    return { status: 'ok', url, fetchedAt, values, ...(note ? { note } : {}) };
  } catch (err) {
    return { status: 'error', url, fetchedAt, error: (err as Error).message, ...(note ? { note } : {}) };
  }
}

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);

export function extractDefillamaAsset(body: unknown): Values {
  const b = body as { currentChainBalances?: Record<string, { peggedCAD?: number }>; price?: number };
  if (!b.currentChainBalances) throw new Error('DefiLlama: no currentChainBalances');
  const values: Values = {};
  for (const [chain, v] of Object.entries(b.currentChainBalances)) values[`currentChainBalances.${chain}.peggedCAD`] = num(v.peggedCAD);
  values.chainCount = Object.keys(b.currentChainBalances).length;
  return values;
}

export function extractDefillamaList(body: unknown, id: string): Values {
  const b = body as { peggedAssets?: { id: string; symbol: string; circulating?: { peggedCAD?: number }; price?: number | null; chains?: string[] }[] };
  const a = b.peggedAssets?.find((x) => x.id === id);
  if (!a) throw new Error(`DefiLlama list: asset ${id} not found`);
  if (a.symbol !== 'CADD') throw new Error(`DefiLlama list: asset ${id} symbol is ${a.symbol}`);
  return {
    'circulating.peggedCAD': num(a.circulating?.peggedCAD),
    price: num(a.price),
    chains: (a.chains ?? []).join(','),
  };
}

export function extractDia(body: unknown): Values {
  const b = body as { Supply?: number; CirculatingSupply?: number; Source?: string; Time?: string; Asset?: { Symbol?: string } };
  if (b.Asset?.Symbol !== 'CADD') throw new Error('DIA: unexpected asset');
  return { Supply: num(b.Supply), CirculatingSupply: num(b.CirculatingSupply), Source: b.Source ?? null, Time: b.Time ?? null };
}

export async function captureTrackers(): Promise<{ defillama: TrackerResult; defillamaList: TrackerResult; dia: TrackerResult }> {
  const [defillama, defillamaList, dia] = await Promise.all([
    capture(TRACKERS.defillamaAsset, extractDefillamaAsset, 'Per-chain token balances as reported by DefiLlama.'),
    capture(
      TRACKERS.defillamaList,
      (b) => extractDefillamaList(b, TRACKERS.defillamaId),
      'List endpoint. In Phase 0 this field equalled the ETH+Base token count multiplied by the listed USD price, despite the peggedCAD key.',
    ),
    capture(TRACKERS.diaSupply, extractDia, 'DIA supply endpoint; DIA reports its own upstream in the Source field.'),
  ]);
  return { defillama, defillamaList, dia };
}
