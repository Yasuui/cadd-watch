import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { REPO_URL } from '@/lib/data';
import { SITE_DESCRIPTION, SITE_NAME, siteUrl } from '@/lib/site';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: `${SITE_NAME} · CADD supply, peg and liquidity, verified on-chain`, template: `%s · ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  alternates: { canonical: '/' },
  openGraph: { type: 'website', siteName: SITE_NAME, locale: 'en_CA' },
  twitter: { card: 'summary_large_image', creator: '@Yasu_eth' },
  authors: [{ name: 'Yonis Diriye', url: 'https://diriye.ca' }],
};

export const viewport: Viewport = { themeColor: '#0c0d0e', colorScheme: 'dark' };

const nav = [
  ['Supply', '/#supply'],
  ['Peg', '/#peg'],
  ['Liquidity', '/#liquidity'],
  ['Trackers', '/#trackers'],
  ['Data', '/#data'],
  ['Method', '/#method'],
] as const;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-CA" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-dvh font-sans">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-panel-2 focus:px-3 focus:py-2">
          Skip to content
        </a>
        <header className="sticky top-0 z-40 border-b border-line/70 bg-bg/80 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-5">
            <Link href="/" className="flex items-center gap-2.5 font-medium tracking-tight">
              <Mark />
              <span>CADD Watch</span>
            </Link>
            <nav aria-label="Sections" className="hidden items-center gap-5 text-sm text-ink-2 md:flex">
              {nav.map(([label, href]) => (
                <a key={href} href={href} className="transition-colors hover:text-ink">{label}</a>
              ))}
            </nav>
            <a href={REPO_URL} className="ml-auto rounded-full border border-line px-3 py-1.5 text-sm text-ink-2 transition-colors hover:border-line-2 hover:text-ink">
              Source on GitHub
            </a>
          </div>
        </header>
        <main id="main">{children}</main>
        <footer className="mt-24 border-t border-line/70">
          <div className="mx-auto grid max-w-6xl gap-6 px-5 py-10 text-sm text-ink-3 md:grid-cols-[1fr_auto]">
            <p className="max-w-2xl">
              Independent public record. Not affiliated with Tetra, CAD Digital, Wealthsimple or any chain listed. Data and
              methodology only: no investment advice and no price predictions. CADD is not covered by CDIC or CIPF.
            </p>
            <p>
              Built by <a className="link" href="https://diriye.ca">Yonis Diriye</a> for{' '}
              <span className="text-ink-2">Standard Bio</span>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}

function Mark() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1" y="1" width="22" height="22" rx="7" fill="#18191c" stroke="#313338" />
      <rect x="6" y="13" width="3" height="5" rx="1" fill="var(--chain-ethereum)" />
      <rect x="10.5" y="9" width="3" height="9" rx="1" fill="var(--chain-base)" />
      <rect x="15" y="6" width="3" height="12" rx="1" fill="var(--chain-tempo)" />
    </svg>
  );
}
