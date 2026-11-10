import { FX } from '../config.ts';
import { getJson } from '../rpc/jsonrpc.ts';
import { parseUnits } from '../units.ts';

export interface ValetResponse {
  seriesDetail?: Record<string, { label?: string; description?: string }>;
  observations?: { d: string; FXUSDCAD?: { v: string } }[];
}

export interface FxObservation {
  observationDate: string;
  usdcad: string;
  description: string;
  sameDayAsSnapshot: boolean;
  source: string;
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Picks the observation for `date`, or the latest one before it (weekends and holidays have none).
 * Throws if the newest usable observation is older than FX.maxAgeDays or the value is malformed.
 */
export function pickObservation(body: ValetResponse, date: string, source: string): FxObservation {
  const obs = (body.observations ?? [])
    .filter((o) => o.d <= date && typeof o.FXUSDCAD?.v === 'string' && o.FXUSDCAD.v.trim() !== '')
    .sort((a, b) => (a.d < b.d ? 1 : -1));
  const best = obs[0];
  if (!best?.FXUSDCAD) throw new Error(`BoC: no FXUSDCAD observation on or before ${date}`);
  if (best.d < addDays(date, -FX.maxAgeDays)) throw new Error(`BoC: newest observation ${best.d} is older than ${FX.maxAgeDays} days`);
  const v = best.FXUSDCAD.v.trim();
  parseUnits(v, 18); // validates exact decimal form
  const rate = Number(v);
  if (!(rate > 1 && rate < 2)) throw new Error(`BoC: implausible USD/CAD ${v}`);
  return {
    observationDate: best.d,
    usdcad: v,
    description: body.seriesDetail?.FXUSDCAD?.description ?? 'Daily average exchange rate of the US dollar in Canadian dollars.',
    sameDayAsSnapshot: best.d === date,
    source,
  };
}

export async function fetchUsdCad(date: string): Promise<FxObservation> {
  const url = FX.url(addDays(date, -10), date);
  return pickObservation(await getJson<ValetResponse>(url), date, url);
}
