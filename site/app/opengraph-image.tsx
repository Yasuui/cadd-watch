import { ImageResponse } from 'next/og';
import { buildSeries, latest, missingDays, num } from '@/lib/data';

export const alt = 'CADD Watch: CADD supply and peg, verified on-chain';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const COLORS = { tempo: '#338ced', base: '#e76624', ethereum: '#00a888', solana: '#d28e05', arc: '#e24d8b' } as const;

export default function OG() {
  const s = latest();
  const total = num(s.supply.total.value);
  const peg = num(s.peg.primary.impliedCadPerCadd);
  const all = buildSeries();
  const series = [...all, ...missingDays(all).map((date) => ({ date, total: 0 }))].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-45);
  const max = Math.max(...series.map((p) => p.total));
  const nf = new Intl.NumberFormat('en-CA', { maximumFractionDigits: 0 });
  const chains = [...s.supply.chains].sort((a, b) => num(b.value) - num(a.value));

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#0c0d0e', color: '#f1f1ef', padding: 64, fontFamily: 'sans-serif' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 28, color: '#a8aaae' }}>
          <div style={{ display: 'flex', gap: 4, alignItems: 'flex-end' }}>
            <div style={{ width: 10, height: 18, background: COLORS.ethereum, borderRadius: 3 }} />
            <div style={{ width: 10, height: 28, background: COLORS.base, borderRadius: 3 }} />
            <div style={{ width: 10, height: 38, background: COLORS.tempo, borderRadius: 3 }} />
          </div>
          CADD Watch · {s.date}
        </div>
        <div style={{ display: 'flex', marginTop: 40, fontSize: 96, fontWeight: 700, letterSpacing: -3 }}>{nf.format(total)} CADD</div>
        <div style={{ display: 'flex', marginTop: 12, fontSize: 34, color: '#a8aaae' }}>
          C${peg.toFixed(4)} per CADD · {chains.map((c) => `${c.chainName} ${((num(c.value) / total) * 100).toFixed(0)}%`).slice(0, 3).join(' · ')}
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, marginTop: 'auto', height: 160 }}>
          {series.map((p) => (
            <div key={p.date} style={{ display: 'flex', flex: 1, height: `${(p.total / max) * 100}%`, background: '#338ced', opacity: 0.35 + 0.65 * (p.total / max), borderRadius: 4 }} />
          ))}
        </div>
        <div style={{ display: 'flex', marginTop: 20, fontSize: 24, color: '#74777c' }}>Read on-chain at pinned blocks. Missing days are left blank. Open data.</div>
      </div>
    ),
    size,
  );
}
