// Exact decimal handling with BigInt. Stored values are never floats.

/** Scale used for sums and products of decimal strings. */
export const SCALE = 18;
const TEN = 10n;

const DECIMAL_RE = /^(\d+)(?:\.(\d+))?$/;

/** raw integer (token base units) -> exact decimal string, trailing fractional zeros trimmed. */
export function formatUnits(raw: bigint, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 77) throw new Error(`bad decimals ${decimals}`);
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  const base = TEN ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  let out = whole.toString();
  if (decimals > 0 && frac > 0n) out += '.' + frac.toString().padStart(decimals, '0').replace(/0+$/, '');
  return neg ? '-' + out : out;
}

/** exact decimal string -> raw integer at `decimals`. Throws if precision would be lost. */
export function parseUnits(value: string, decimals: number): bigint {
  const m = DECIMAL_RE.exec(value.trim());
  if (!m) throw new Error(`not a non-negative decimal: ${JSON.stringify(value)}`);
  const whole = m[1] ?? '0';
  const frac = (m[2] ?? '').replace(/0+$/, '');
  if (frac.length > decimals) throw new Error(`${value} has more than ${decimals} fractional digits`);
  return BigInt(whole) * TEN ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
}

export function sumDecimals(values: string[]): string {
  return formatUnits(values.reduce((acc, v) => acc + parseUnits(v, SCALE), 0n), SCALE);
}

/** a * b, truncated (not rounded) to SCALE fractional digits. */
export function mulDecimals(a: string, b: string): string {
  return formatUnits((parseUnits(a, SCALE) * parseUnits(b, SCALE)) / TEN ** BigInt(SCALE), SCALE);
}

/** a / b, truncated to SCALE fractional digits. */
export function divDecimals(a: string, b: string): string {
  const den = parseUnits(b, SCALE);
  if (den === 0n) throw new Error('division by zero');
  return formatUnits((parseUnits(a, SCALE) * TEN ** BigInt(SCALE)) / den, SCALE);
}

export function compareDecimals(a: string, b: string): -1 | 0 | 1 {
  const x = parseUnits(a, SCALE), y = parseUnits(b, SCALE);
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * Uniswap-v3-style sqrtPriceX96 -> human price of token0 in units of token1, truncated to SCALE digits.
 * price = (sqrtP^2 / 2^192) * 10^(decimals0 - decimals1)
 */
export function sqrtPriceX96ToPrice(sqrtPriceX96: bigint, decimals0: number, decimals1: number): string {
  if (sqrtPriceX96 <= 0n) throw new Error('sqrtPriceX96 must be positive');
  let num = sqrtPriceX96 * sqrtPriceX96 * TEN ** BigInt(SCALE);
  let den = 1n << 192n;
  const shift = decimals0 - decimals1;
  if (shift >= 0) num *= TEN ** BigInt(shift);
  else den *= TEN ** BigInt(-shift);
  return formatUnits(num / den, SCALE);
}

/** Round a decimal string half-up to `places` for display only. Never store the result. */
export function toFixedDisplay(value: string, places: number): string {
  const raw = parseUnits(value, SCALE);
  const step = TEN ** BigInt(SCALE - places);
  const rounded = ((raw + step / 2n) / step) * step;
  const s = formatUnits(rounded, SCALE);
  const [w, f = ''] = s.split('.');
  return places === 0 ? (w ?? '0') : `${w}.${f.padEnd(places, '0')}`;
}
