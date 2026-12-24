'use client';

import { type RefObject, useEffect, useState } from 'react';

/** Pixel size of a chart's box, so SVG text and strokes keep their size on a phone instead of scaling down with the viewBox. */
export function useBoxSize(ref: RefObject<HTMLElement | null>, initial: { w: number; h: number }) {
  const [size, setSize] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry?.contentRect.width ?? 0);
      const h = Math.round(entry?.contentRect.height ?? 0);
      if (w > 0 && h > 0) setSize({ w, h });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Keeps every nth date label so neighbours never overlap. */
export function thin(ticks: string[], plotWidth: number, labelWidth = 56) {
  const step = Math.max(1, Math.ceil((ticks.length * labelWidth) / plotWidth));
  return ticks.filter((_, i) => i % step === 0);
}
