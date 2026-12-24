import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-5 py-32 text-center">
      <p className="font-mono text-xs uppercase tracking-[0.14em] text-ink-3">404</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">No snapshot here</h1>
      <p className="mt-3 text-ink-2">Days with no validated snapshot are left empty on purpose. Pick a recorded day from the dashboard archive.</p>
      <Link href="/#method" className="mt-8 inline-flex min-h-11 items-center rounded-xl bg-ink px-4 font-medium text-bg hover:bg-accent">Go to the archive</Link>
    </div>
  );
}
