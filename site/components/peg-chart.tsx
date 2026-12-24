'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { thin, useBoxSize } from './use-box-size';

type Point = { date: string; base: number; eth: number };

const PAD = { t: 14, r: 12, b: 30, l: 44 };
const DAY = 86_400_000;
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
const mo = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fmt = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)} bps`;

export function PegChart({ points }: { points: Point[] }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const { w: W, h: H } = useBoxSize(box, { w: 1000, h: 300 });
  const [active, setActive] = useState<number | null>(null);

  const geo = useMemo(() => {
    const t0 = t(points[0]!.date);
    const t1 = t(points[points.length - 1]!.date);
    const span = Math.max(t1 - t0, DAY);
    const ext = Math.max(60, ...points.flatMap((p) => [Math.abs(p.base), Math.abs(p.eth)])) * 1.1;
    const lim = [60, 100, 150, 200, 300, 500, 800, 1000, 2000].find((l) => l >= ext) ?? Math.ceil(ext / 1000) * 1000;
    const x = (d: string) => PAD.l + ((t(d) - t0) / span) * (W - PAD.l - PAD.r);
    const y = (v: number) => PAD.t + ((lim - v) / (2 * lim)) * (H - PAD.t - PAD.b);
    const line = (k: 'base' | 'eth') => {
      let d = '';
      points.forEach((p, i) => {
        const prev = points[i - 1];
        const jump = !prev || t(p.date) - t(prev.date) > DAY;
        d += `${jump ? 'M' : 'L'}${x(p.date)},${y(p[k])}`;
      });
      return d;
    };
    const ticks = [-lim, -lim / 2, 0, lim / 2, lim];
    const xTicks = points.filter((p) => { const dd = new Date(t(p.date)).getUTCDate(); return dd === 1 || dd === 15; }).map((p) => p.date);
    return { x, y, base: line('base'), eth: line('eth'), ticks, xTicks: thin(xTicks, W - PAD.l - PAD.r) };
  }, [points, W, H]);

  const pick = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const sx = ((clientX - r.left) / r.width) * W;
    let best = 0;
    let bd = Infinity;
    points.forEach((p, i) => { const d = Math.abs(geo.x(p.date) - sx); if (d < bd) { bd = d; best = i; } });
    setActive(best);
  };

  const p = active == null ? null : points[active]!;
  const left = p ? (geo.x(p.date) / W) * 100 : 0;

  return (
    <div>
      <div
        ref={box}
        role="img"
        aria-labelledby={`${id}-d`}
        tabIndex={0}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          setActive((a) => Math.min(points.length - 1, Math.max(0, (a ?? points.length - 1) + (e.key === 'ArrowRight' ? 1 : -1))));
        }}
        className="relative h-60 touch-pan-y select-none rounded-xl md:h-[300px]"
      >
        <span id={`${id}-d`} className="sr-only">Daily deviation of CADD from one Canadian dollar, in basis points, for the Base pool spot price and the Ethereum Curve sale quote. Use left and right arrow keys to read each day.</span>
        <svg viewBox={`0 0 ${W} ${H}`} className="block size-full overflow-visible" aria-hidden="true">
          <rect x={PAD.l} width={W - PAD.l - PAD.r} y={geo.y(50)} height={geo.y(-50) - geo.y(50)} fill="#18191c" />
          {geo.ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={geo.y(v)} y2={geo.y(v)} stroke={v === 0 ? '#4a4d52' : '#1f2124'} />
              <text x={PAD.l - 10} y={geo.y(v)} dy="0.32em" textAnchor="end" className="fill-ink-3 font-mono text-[11px]">{v > 0 ? `+${v}` : v}</text>
            </g>
          ))}
          {geo.xTicks.map((d) => (
            <text key={d} x={geo.x(d)} y={H - 8} textAnchor="middle" className="fill-ink-3 font-mono text-[11px]">{mo.format(new Date(t(d)))}</text>
          ))}
          <path d={geo.eth} fill="none" stroke="var(--chain-ethereum)" strokeWidth="2" strokeLinejoin="round" />
          <path d={geo.base} fill="none" stroke="var(--chain-base)" strokeWidth="2" strokeLinejoin="round" />
          {p && (
            <g>
              <line x1={geo.x(p.date)} x2={geo.x(p.date)} y1={PAD.t} y2={H - PAD.b} stroke="#e8e3d6" strokeOpacity="0.5" />
              <circle cx={geo.x(p.date)} cy={geo.y(p.base)} r="4" fill="#0c0d0e" stroke="var(--chain-base)" strokeWidth="2" />
              <circle cx={geo.x(p.date)} cy={geo.y(p.eth)} r="4" fill="#0c0d0e" stroke="var(--chain-ethereum)" strokeWidth="2" />
            </g>
          )}
        </svg>
        {p && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-60 rounded-xl border border-line-2 bg-panel-2/95 p-3 text-sm shadow-2xl backdrop-blur"
            style={{ left: `clamp(0px, calc(${left}% ${left > 60 ? '- 16rem' : '+ 1rem'}), calc(100% - 15rem))` }}
          >
            <div className="mb-2 font-medium">{mo.format(new Date(t(p.date)))}</div>
            <div className="flex items-center gap-2"><span className="h-0.5 w-3 rounded" style={{ background: 'var(--chain-base)' }} /><span className="text-ink-2">Base spot</span><span className="tnum ml-auto">{fmt(p.base)}</span></div>
            <div className="mt-1 flex items-center gap-2"><span className="h-0.5 w-3 rounded" style={{ background: 'var(--chain-ethereum)' }} /><span className="text-ink-2">Ethereum sale</span><span className="tnum ml-auto">{fmt(p.eth)}</span></div>
          </div>
        )}
      </div>
      <p className="receipt mt-3">Basis points from C$1. Shaded: within 50 bps. Lines break where days are missing.</p>
      {/* Outside the img role, whose contents assistive tech does not read. */}
      <p role="status" className="sr-only">
        {p && `${mo.format(new Date(t(p.date)))}: Base spot ${fmt(p.base)}, Ethereum sale ${fmt(p.eth)}.`}
      </p>
    </div>
  );
}
