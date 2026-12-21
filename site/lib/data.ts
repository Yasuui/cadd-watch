import 'server-only';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/* Snapshots are the collector's immutable daily files (../data/snapshots/YYYY-MM-DD.json).
   Only the fields the site renders are typed here; the collector's zod schema is the source of truth. */

export type ChainId = 'tempo' | 'base' | 'ethereum' | 'solana' | 'arc';

type Anchor =
  | { kind: 'evm-block'; chainId: number; number: string; hash: string; timestamp: string }
  | { kind: 'solana-slot'; slot: number; blockTime: string };

type SupplyEntry = {
  chain: ChainId;
  chainName: string;
  token: string;
  decimals: number;
  value: string;
  anchor: Anchor;
  sources: { rpcHost: string; ok: boolean }[];
  crossChecked: boolean;
  method: string;
};

type Pool = {
  chain: 'ethereum' | 'base' | 'solana';
  pool: string;
  label: string;
  anchor: Anchor;
  caddHeld: { value: string };
  quoteHeld: { symbol: string; value: string };
};

type Tracker = { status: 'ok' | 'error'; url: string; fetchedAt: string; values?: Record<string, string | number | null> };

export type RawSnapshot = {
  date: string;
  collectedAt: string;
  collector: { version: string; gitSha: string };
  asset: { addressSource: string };
  supply: { chains: SupplyEntry[]; total: { value: string; method: string } };
  liquidity: { pools: Pool[]; method: string };
  peg: {
    fx: { observationDate: string; usdcad: string; sameDayAsSnapshot: boolean; source: string };
    primary: { venue: string; pool: string; anchor: Anchor; usdcPerCadd: string; impliedCadPerCadd: string; method: string };
    secondary: { venue: string; pool: string; anchor: Anchor; usdcPerCadd: string; impliedCadPerCadd: string; method: string };
    assumptions: string[];
  };
  trackers: { defillama: Tracker; defillamaList: Tracker; dia: Tracker };
  issuerDisclosures: {
    dailyReserveReport: { status: 'ok' | 'error'; viewUrl: string; sha256?: string; archivedPath?: string; httpLastModified?: string; note: string };
  };
  validation: { previousSnapshot: string | null; allowJumpReason: string | null; checks: { name: string; passed: boolean; blocking: boolean; detail: string }[] };
  notes: string[];
};

/* A reconstructed day (../data/backfill/YYYY-MM-DD.json) was read later from archive state at the
   day's scheduled collection time. It has no trackers or issuer report, and is always labelled. */
export type RawReconstructed = Pick<RawSnapshot, 'date' | 'supply' | 'liquidity' | 'peg' | 'notes'> & {
  kind: 'reconstructed';
  targetTime: string;
  reconstructedAt: string;
  reconstruction: { reason: string; method: string; bracket: { before: string; after: string }; notCaptured: string[] };
  validation: { checks: { name: string; passed: boolean; blocking: boolean; detail: string }[] };
};

export const REPO = 'Yasuui/cadd-watch';
export const REPO_URL = `https://github.com/${REPO}`;
export const COLAB_URL = `https://colab.research.google.com/github/${REPO}/blob/main/notebooks/cadd_watch.ipynb`;

export const CHAINS: Record<ChainId, { name: string; color: string; explorer?: string; token?: (a: string) => string; block?: (a: Anchor) => string }> = {
  tempo: {
    name: 'Tempo', color: 'var(--chain-tempo)',
    token: (a) => `https://tempo.com/explorer/address/${a}/?tab=token`,
    block: (a) => (a.kind === 'evm-block' ? `https://tempo.com/explorer/block/${a.number}/` : ''),
  },
  base: {
    name: 'Base', color: 'var(--chain-base)',
    token: (a) => `https://basescan.org/token/${a}`,
    block: (a) => (a.kind === 'evm-block' ? `https://basescan.org/block/${a.number}` : ''),
  },
  ethereum: {
    name: 'Ethereum', color: 'var(--chain-ethereum)',
    token: (a) => `https://etherscan.io/token/${a}`,
    block: (a) => (a.kind === 'evm-block' ? `https://etherscan.io/block/${a.number}` : ''),
  },
  solana: {
    name: 'Solana', color: 'var(--chain-solana)',
    token: (a) => `https://solscan.io/token/${a}`,
    block: (a) => (a.kind === 'solana-slot' ? `https://solscan.io/block/${a.slot}` : ''),
  },
  arc: { name: 'Arc', color: 'var(--chain-arc)' },
};

/** Fixed stacking and legend order. Colour follows the chain, never its rank. */
export const CHAIN_ORDER: ChainId[] = ['tempo', 'base', 'ethereum', 'solana', 'arc'];

const SNAPSHOT_DIR = path.join(process.cwd(), '..', 'data', 'snapshots');
const BACKFILL_DIR = path.join(process.cwd(), '..', 'data', 'backfill');

let cache: RawSnapshot[] | null = null;
let reconCache: RawReconstructed[] | null = null;

/** Reconstructed days whose blocking checks passed, for dates with no recorded snapshot. */
export function loadReconstructed(): RawReconstructed[] {
  if (reconCache) return reconCache;
  const recorded = new Set(loadSnapshots().map((s) => s.date));
  const files = existsSync(BACKFILL_DIR) ? readdirSync(BACKFILL_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort() : [];
  reconCache = files
    .map((f) => JSON.parse(readFileSync(path.join(BACKFILL_DIR, f), 'utf8')) as RawReconstructed)
    .filter((r) => r.kind === 'reconstructed' && !recorded.has(r.date) && r.validation.checks.every((c) => !c.blocking || c.passed));
  return reconCache;
}

export function loadSnapshots(): RawSnapshot[] {
  if (cache) return cache;
  const files = readdirSync(SNAPSHOT_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  if (!files.length) throw new Error(`No snapshots found in ${SNAPSHOT_DIR}`);
  const all = files.map((f) => JSON.parse(readFileSync(path.join(SNAPSHOT_DIR, f), 'utf8')) as RawSnapshot);
  // Publish only snapshots whose blocking checks all passed, the same rule the collector's publisher used.
  cache = all.filter((s) => s.validation.checks.every((c) => !c.blocking || c.passed));
  return cache;
}

export const num = (s: string | number | null | undefined) => (s == null ? NaN : typeof s === 'number' ? s : Number(s));

export function anchorTime(a: Anchor) {
  return a.kind === 'evm-block' ? a.timestamp : a.blockTime;
}
export function anchorLabel(a: Anchor) {
  return a.kind === 'evm-block' ? `block ${Number(a.number).toLocaleString('en-CA')}` : `slot ${a.slot.toLocaleString('en-CA')}`;
}

export type SeriesPoint = {
  date: string;
  total: number;
  chains: Record<ChainId, number>;
  pegBase: number;
  pegEth: number;
  defillama: number | null;
  dia: number | null;
  /** Read later from archive state, not on the day. */
  reconstructed: boolean;
};

function defillamaTotal(s: RawSnapshot): number | null {
  const v = s.trackers.defillama.values;
  if (s.trackers.defillama.status !== 'ok' || !v) return null;
  const parts = Object.entries(v).filter(([k]) => k.startsWith('currentChainBalances.')).map(([, x]) => num(x));
  // A missing chain balance makes the tracker's total unknown, not smaller: never sum it as zero.
  if (!parts.length || parts.some((x) => !Number.isFinite(x))) return null;
  return parts.reduce((a, b) => a + b, 0);
}

function diaTotal(s: RawSnapshot): number | null {
  const v = s.trackers.dia.values;
  if (s.trackers.dia.status !== 'ok' || !v) return null;
  const n = num(v.CirculatingSupply ?? v.Supply);
  return Number.isFinite(n) ? n : null;
}

export function buildSeries(snaps = loadSnapshots(), recon = loadReconstructed()): SeriesPoint[] {
  const point = (s: Pick<RawSnapshot, 'date' | 'supply' | 'peg'>, reconstructed: boolean, defillama: number | null, dia: number | null): SeriesPoint => {
    const chains = Object.fromEntries(CHAIN_ORDER.map((c) => [c, 0])) as Record<ChainId, number>;
    for (const e of s.supply.chains) chains[e.chain] = num(e.value);
    return {
      date: s.date,
      total: num(s.supply.total.value),
      chains,
      pegBase: num(s.peg.primary.impliedCadPerCadd),
      pegEth: num(s.peg.secondary.impliedCadPerCadd),
      defillama,
      dia,
      reconstructed,
    };
  };
  return [
    ...snaps.map((s) => point(s, false, defillamaTotal(s), diaTotal(s))),
    ...recon.map((r) => point(r, true, null, null)),
  ].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function latest() {
  const snaps = loadSnapshots();
  return snaps[snaps.length - 1]!;
}

export function previous(date: string) {
  const snaps = loadSnapshots();
  const i = snaps.findIndex((s) => s.date === date);
  return i > 0 ? snaps[i - 1]! : null;
}

export function getSnapshot(date: string) {
  return loadSnapshots().find((s) => s.date === date) ?? null;
}

/** Days with no validated snapshot between the first and last date: shown as gaps, never interpolated. */
export function missingDays(series = buildSeries()): string[] {
  if (series.length < 2) return [];
  const have = new Set(series.map((p) => p.date));
  const out: string[] = [];
  const end = new Date(`${series[series.length - 1]!.date}T00:00:00Z`);
  for (let d = new Date(`${series[0]!.date}T00:00:00Z`); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    if (!have.has(k)) out.push(k);
  }
  return out;
}

export function rawFileUrl(p: string) {
  return `https://raw.githubusercontent.com/${REPO}/main/${p}`;
}
export function blobUrl(p: string) {
  return `${REPO_URL}/blob/main/${p}`;
}
