'use client';

import { useCallback, useId, useMemo, useRef, useState } from 'react';

type ChainKey = 'tempo' | 'base' | 'ethereum' | 'solana' | 'arc';
type Point = { date: string; total: number; chains: Record<ChainKey, number>; reconstructed?: boolean };
type ChainMeta = { id: ChainKey; name: string; color: string };

const W = 1000;
const H = 340;
const PAD = { t: 16, r: 12, b: 30, l: 56 };
const DAY = 86_400_000;

const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
const nf = new Intl.NumberFormat('en-CA', { maximumFractionDigits: 0 });
const mo = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function niceMax(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  const step = [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10].find((s) => n <= s) ?? 10;
  return step * p;
}
const axis = (v: number) => (v === 0 ? '0' : v >= 1e6 ? `${v / 1e6}M` : `${v / 1e3}K`);

export function SupplyChart({ points, chains }: { points: Point[]; chains: ChainMeta[] }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);

  const geo = useMemo(() => {
    const t0 = t(points[0]!.date);
    const t1 = t(points[points.length - 1]!.date);
    const span = Math.max(t1 - t0, DAY);
    const yMax = niceMax(Math.max(...points.map((p) => p.total)) * 1.08);
    const x = (d: string) => PAD.l + ((t(d) - t0) / span) * (W - PAD.l - PAD.r);
    const y = (v: number) => H - PAD.b - (v / yMax) * (H - PAD.t - PAD.b);

    // Runs of consecutive days. A missing day breaks the run: gaps are drawn as gaps, never interpolated.
    const runs: Point[][] = [];
    for (const p of points) {
      const last = runs[runs.length - 1];
      if (last && t(p.date) - t(last[last.length - 1]!.date) <= DAY) last.push(p);
      else runs.push([p]);
    }

    const layers = chains.map((c, ci) => ({
      ...c,
      paths: runs.map((run) => {
        const lower = (p: Point) => chains.slice(0, ci).reduce((s, k) => s + p.chains[k.id], 0);
        const upper = (p: Point) => lower(p) + p.chains[c.id];
        const pts = run.length === 1 ? [run[0]!, run[0]!] : run;
        const offset = run.length === 1 ? 3 : 0; // a lone day still shows as a thin column
        const top = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.date) + (i ? offset : -offset)},${y(upper(p))}`).join('');
        const bot = [...pts].reverse().map((p, i) => `L${x(p.date) + (i ? -offset : offset)},${y(lower(p))}`).join('');
        return `${top}${bot}Z`;
      }),
    }));

    const gaps = runs.slice(1).map((run, i) => {
      const a = runs[i]![runs[i]!.length - 1]!;
      const b = run[0]!;
      return { x1: x(a.date), x2: x(b.date), y1: y(a.total), y2: y(b.total), days: Math.round((t(b.date) - t(a.date)) / DAY) - 1 };
    });

    // Reconstructed days: a half-day band either side of the point, drawn over the layers.
    const dayW = (W - PAD.l - PAD.r) / Math.max(1, span / DAY);
    const recon = points.filter((p) => p.reconstructed).map((p) => ({
      x: Math.max(PAD.l, x(p.date) - dayW / 2),
      w: Math.min(dayW, W - PAD.r - Math.max(PAD.l, x(p.date) - dayW / 2)),
      y: y(p.total),
    }));

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
    const xTicks: string[] = [];
    for (let d = new Date(t0); d.getTime() <= t1; d.setUTCDate(d.getUTCDate() + 1)) {
      const k = d.toISOString().slice(0, 10);
      if (d.getUTCDate() === 1 || d.getUTCDate() === 15) xTicks.push(k);
    }
    return { x, y, layers, gaps, recon, yTicks, xTicks };
  }, [points, chains]);

  const pick = useCallback(
    (clientX: number) => {
      const el = box.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const sx = ((clientX - r.left) / r.width) * W;
      let best = 0;
      let bd = Infinity;
      points.forEach((p, i) => {
        const d = Math.abs(geo.x(p.date) - sx);
        if (d < bd) { bd = d; best = i; }
      });
      setActive(best);
    },
    [points, geo],
  );

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setActive((a) => {
        const cur = a ?? points.length - 1;
        return Math.min(points.length - 1, Math.max(0, cur + (e.key === 'ArrowRight' ? 1 : -1)));
      });
    } else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(points.length - 1);
    else if (e.key === 'Escape') setActive(null);
  };

  const p = active == null ? null : points[active]!;
  const left = p ? (geo.x(p.date) / W) * 100 : 0;

  return (
    <div className="relative">
      <div
        ref={box}
        role="img"
        aria-labelledby={`${id}-desc`}
        tabIndex={0}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        className="relative touch-pan-y select-none rounded-xl outline-offset-4"
      >
        <span id={`${id}-desc`} className="sr-only">
          Stacked area chart of daily CADD supply by chain. Use left and right arrow keys to read each day. The table below has the same values.
        </span>
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" aria-hidden="true">
          <defs>
            <pattern id={`${id}-hatch`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke="#2a2c30" strokeWidth="2" />
            </pattern>
            <pattern id={`${id}-recon`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
              <line x1="0" y1="0" x2="0" y2="5" stroke="#0c0d0e" strokeOpacity="0.55" strokeWidth="1.6" />
            </pattern>
          </defs>
          {geo.yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={geo.y(v)} y2={geo.y(v)} stroke="#1f2124" />
              <text x={PAD.l - 10} y={geo.y(v)} dy="0.32em" textAnchor="end" className="fill-ink-3 font-mono text-[11px]">{axis(v)}</text>
            </g>
          ))}
          {geo.xTicks.map((d) => (
            <text key={d} x={geo.x(d)} y={H - 8} textAnchor="middle" className="fill-ink-3 font-mono text-[11px]">{mo.format(new Date(t(d)))}</text>
          ))}
          {geo.gaps.map((g, i) => (
            <g key={i}>
              <rect x={g.x1 + 2} width={Math.max(0, g.x2 - g.x1 - 4)} y={PAD.t} height={H - PAD.t - PAD.b} fill={`url(#${id}-hatch)`} opacity="0.7" />
              <line x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} stroke="#74777c" strokeDasharray="3 4" strokeWidth="1.25" />
            </g>
          ))}
          {geo.layers.map((l) =>
            l.paths.map((d, i) => <path key={`${l.id}-${i}`} d={d} fill={l.color} stroke="#0c0d0e" strokeWidth="1.25" strokeLinejoin="round" />),
          )}
          {geo.recon.map((r, i) => (
            <g key={`r${i}`}>
              <rect x={r.x} width={r.w} y={r.y} height={H - PAD.b - r.y} fill={`url(#${id}-recon)`} />
              <line x1={r.x} x2={r.x + r.w} y1={r.y} y2={r.y} stroke="#e8e3d6" strokeOpacity="0.7" strokeDasharray="2 3" strokeWidth="1.25" />
            </g>
          ))}
          {p && (
            <g>
              <line x1={geo.x(p.date)} x2={geo.x(p.date)} y1={PAD.t} y2={H - PAD.b} stroke="#e8e3d6" strokeOpacity="0.55" />
              <circle cx={geo.x(p.date)} cy={geo.y(p.total)} r="4.5" fill="#0c0d0e" stroke="#f1f1ef" strokeWidth="2" />
            </g>
          )}
        </svg>
        {p && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-56 rounded-xl border border-line-2 bg-panel-2/95 p-3 text-sm shadow-2xl backdrop-blur"
            style={{ left: `clamp(0px, calc(${left}% ${left > 60 ? '- 15rem' : '+ 1rem'}), calc(100% - 14rem))` }}
            aria-live="polite"
          >
            <div className="mb-2 flex items-baseline justify-between">
              <span className="font-medium">{mo.format(new Date(t(p.date)))}</span>
              <span className="font-mono text-xs text-ink-3">{p.reconstructed ? 'reconstructed' : 'UTC'}</span>
            </div>
            <ul className="space-y-1">
              {[...chains].reverse().map((c) => (
                <li key={c.id} className="flex items-center gap-2">
                  <span className="size-2.5 rounded-[3px]" style={{ background: c.color }} />
                  <span className="text-ink-2">{c.name}</span>
                  <span className="tnum ml-auto">{nf.format(p.chains[c.id])}</span>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex justify-between border-t border-line pt-2">
              <span className="text-ink-2">Total</span>
              <span className="tnum font-medium">{nf.format(p.total)}</span>
            </div>
          </div>
        )}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink-2" aria-label="Legend">
        {chains.map((c) => (
          <li key={c.id} className="flex items-center gap-2">
            <span className="size-2.5 rounded-[3px]" style={{ background: c.color }} />
            {c.name}
          </li>
        ))}
        <li className="flex items-center gap-2">
          <svg width="22" height="10" aria-hidden="true"><line x1="0" y1="5" x2="22" y2="5" stroke="#74777c" strokeDasharray="3 4" strokeWidth="1.5" /></svg>
          No validated snapshot
        </li>
        <li className="flex items-center gap-2">
          <svg width="14" height="12" aria-hidden="true"><rect width="14" height="12" rx="2" fill="#74777c" /><path d="M-2 14 L14 -2 M4 14 L16 2" stroke="#0c0d0e" strokeOpacity="0.6" strokeWidth="1.6" /></svg>
          Reconstructed later from archive state
        </li>
      </ul>
    </div>
  );
}
