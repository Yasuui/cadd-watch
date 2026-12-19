'use client';

import { useState } from 'react';

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'error'>('idle');
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState('done');
        } catch {
          setState('error');
        }
        setTimeout(() => setState('idle'), 1600);
      }}
      className="inline-flex min-h-9 items-center rounded-lg border border-line px-3 text-sm text-ink-2 transition-colors hover:border-line-2 hover:text-ink active:scale-[0.98] motion-reduce:active:scale-100"
      aria-live="polite"
    >
      {state === 'done' ? 'Copied' : state === 'error' ? 'Copy failed' : label}
    </button>
  );
}
