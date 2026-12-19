'use client';

import { useEffect, useState } from 'react';

/** Live age of the latest collection. Rendered on the client so a static page never claims a stale "x hours ago". */
export function Freshness({ collectedAt }: { collectedAt: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const iso = new Date(collectedAt);
  const stamp = `${iso.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  if (now == null) return <span className="text-ink-2">Collected {stamp}</span>;

  const h = (now - iso.getTime()) / 3_600_000;
  const state = h < 30 ? 'good' : h < 54 ? 'warn' : 'bad';
  const label = state === 'good' ? 'Current' : state === 'warn' ? 'Late' : 'Stale';
  const age = h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
  const color = state === 'good' ? 'var(--color-good)' : state === 'warn' ? 'var(--color-warn)' : 'var(--color-bad)';

  return (
    <span className="inline-flex items-center gap-2">
      <span className="relative flex size-2" aria-hidden="true">
        {state === 'good' && <span className="absolute inline-flex size-full animate-ping rounded-full opacity-40 motion-reduce:hidden" style={{ background: color }} />}
        <span className="relative inline-flex size-2 rounded-full" style={{ background: color }} />
      </span>
      <span className="font-medium" style={{ color }}>{label}</span>
      <span className="text-ink-2">· collected {age}</span>
      <time dateTime={collectedAt} className="receipt hidden sm:inline">{stamp}</time>
    </span>
  );
}
