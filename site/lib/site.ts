export const SITE_NAME = 'CADD Watch';
export const SITE_DESCRIPTION =
  'Independent, block-pinned daily record of CADD, the Canadian-dollar stablecoin: supply on every chain, the peg in CAD terms, pool liquidity and tracker accuracy. Open data, no keys.';

export function siteUrl() {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL;
  if (explicit) return explicit.replace(/\/$/, '');
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (prod) return `https://${prod}`;
  return 'http://localhost:3000';
}
