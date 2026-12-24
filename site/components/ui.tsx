import { CHAINS, anchorLabel, anchorTime, type ChainId } from '@/lib/data';
import { utcTime } from '@/lib/format';

type Anchor = Parameters<typeof anchorLabel>[0];

export function Section({ id, eyebrow, title, lede, children }: { id: string; eyebrow: string; title: string; lede?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="mx-auto mt-20 max-w-6xl scroll-mt-20 px-5">
      <p className="font-mono text-xs uppercase tracking-[0.14em] text-ink-3">{eyebrow}</p>
      <h2 id={`${id}-h`} className="mt-2 text-2xl font-semibold tracking-tight md:text-[28px]">{title}</h2>
      {lede && <div className="mt-3 max-w-[68ch] text-ink-2">{lede}</div>}
      <div className="mt-8">{children}</div>
    </section>
  );
}

/** The signature detail: where a number was read, linked to the block on the chain's explorer. */
export function Receipt({ chain, anchor, extra }: { chain: ChainId; anchor: Anchor; extra?: string }) {
  const href = CHAINS[chain].block?.(anchor);
  const label = anchorLabel(anchor);
  return (
    <span className="receipt">
      {CHAINS[chain].name} · {href ? <a href={href}>{label}</a> : label} · {utcTime(anchorTime(anchor))}
      {extra ? ` · ${extra}` : ''}
    </span>
  );
}

export function ChainDot({ chain }: { chain: ChainId }) {
  return <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: CHAINS[chain].color }} />;
}

export function Stat({ label, value, unit, sub, receipt }: { label: string; value: string; unit?: string; sub?: React.ReactNode; receipt?: React.ReactNode }) {
  return (
    <div className="card flex flex-col p-5 md:p-6">
      <p className="text-sm text-ink-2">{label}</p>
      <p className="tnum mt-3 text-[34px] font-semibold leading-none tracking-tight md:text-[40px]">
        {value}
        {unit && <span className="ml-1.5 text-base font-medium text-ink-3">{unit}</span>}
      </p>
      {sub && <div className="mt-3 text-sm text-ink-2">{sub}</div>}
      {receipt && <div className="mt-auto pt-5">{receipt}</div>}
    </div>
  );
}

export function Delta({ value, suffix = '' }: { value: number; suffix?: string }) {
  const up = value > 0;
  const flat = Math.abs(value) < 1e-9;
  return (
    <span className="tnum" style={{ color: flat ? 'var(--color-ink-2)' : up ? 'var(--color-good)' : 'var(--color-bad)' }}>
      {flat ? '±0' : `${up ? '▲' : '▼'} ${Math.abs(value).toLocaleString('en-CA', { maximumFractionDigits: 2 })}`}
      {suffix}
    </span>
  );
}

export function Table({ caption, head, children }: { caption: string; head: string[]; children: React.ReactNode }) {
  return (
    <div className="card overflow-x-auto [&_td_.receipt]:whitespace-nowrap" role="region" aria-label={caption} tabIndex={0}>
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line text-xs uppercase tracking-wider text-ink-3">
            {head.map((h, i) => (
              <th key={`${h}-${i}`} scope="col" className={`px-5 py-3 font-medium ${i > 0 && /supply|share|cadd|held|on-chain|defillama|dia|gap|value/i.test(h) ? 'text-right' : ''}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">{children}</tbody>
      </table>
    </div>
  );
}
