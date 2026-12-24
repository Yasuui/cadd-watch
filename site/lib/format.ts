const nf0 = new Intl.NumberFormat('en-CA', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf4 = new Intl.NumberFormat('en-CA', { minimumFractionDigits: 4, maximumFractionDigits: 4 });

export const int = (n: number) => nf0.format(n);
export const two = (n: number) => nf2.format(n);
export const four = (n: number) => nf4.format(n);

export function compact(n: number) {
  if (Math.abs(n) >= 1e6) return `${nf2.format(n / 1e6)}M`;
  if (Math.abs(n) >= 1e3) return `${nf0.format(n / 1e3)}K`;
  return nf0.format(n);
}

/** Deviation from C$1 in basis points, signed. */
export const bps = (cadPerCadd: number) => (cadPerCadd - 1) * 1e4;
export const signed = (n: number, digits = 1) => {
  const r = Number(Math.abs(n).toFixed(digits));
  return `${r === 0 ? '' : n > 0 ? '+' : '−'}${r.toFixed(digits)}`;
};
export const signedInt = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${int(Math.abs(n))}`;
export const pct = (n: number, digits = 1) => `${signed(n * 100, digits)}%`;

const df = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const dfShort = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const tf = new Intl.DateTimeFormat('en-CA', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' });

export const day = (iso: string) => df.format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso));
export const dayShort = (iso: string) => dfShort.format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso));
export const utcTime = (iso: string) => `${tf.format(new Date(iso))} UTC`;
export const shortAddr = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
