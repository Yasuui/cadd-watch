import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CopyButton } from '@/components/copy-button';
import { ChainDot, Receipt, Table } from '@/components/ui';
import { getSnapshot, loadSnapshots, num, previous } from '@/lib/data';
import { bps, day, four, int, signed, signedInt, two, utcTime } from '@/lib/format';
import { siteUrl } from '@/lib/site';

export const dynamicParams = false;

export function generateStaticParams() {
  return loadSnapshots().map((s) => ({ date: s.date }));
}

export async function generateMetadata({ params }: { params: Promise<{ date: string }> }): Promise<Metadata> {
  const { date } = await params;
  const s = getSnapshot(date);
  if (!s) return {};
  const total = num(s.supply.total.value);
  return {
    title: `CADD on ${day(date)}`,
    description: `CADD supply ${int(total)} across ${s.supply.chains.length} chains on ${day(date)}, implied C$${four(num(s.peg.primary.impliedCadPerCadd))} per CADD. Read on-chain at pinned blocks.`,
    alternates: { canonical: `/snapshot/${date}` },
  };
}

export default async function SnapshotPage({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  const s = getSnapshot(date);
  if (!s) notFound();
  const all = loadSnapshots();
  const i = all.findIndex((x) => x.date === date);
  const prev = previous(date);
  const next = all[i + 1];
  const total = num(s.supply.total.value);
  const chains = [...s.supply.chains].sort((a, b) => num(b.value) - num(a.value));
  const peg = num(s.peg.primary.impliedCadPerCadd);
  const citation = `CADD Watch (${day(date)}). CADD supply ${int(total)} across ${s.supply.chains.length} chains, read on-chain at pinned blocks. ${siteUrl()}/snapshot/${date}`;
  const failed = s.validation.checks.filter((c) => !c.passed);

  return (
    <article className="mx-auto max-w-6xl px-5 pt-12">
      <nav aria-label="Snapshot navigation" className="flex flex-wrap items-center gap-3 text-sm text-ink-2">
        <Link className="link" href="/">All data</Link>
        <span aria-hidden="true">/</span>
        <span>Snapshot</span>
        <span className="ml-auto flex gap-2">
          {prev && <Link className="rounded-lg border border-line px-3 py-1.5 hover:border-line-2 hover:text-ink" href={`/snapshot/${prev.date}`}>← {prev.date}</Link>}
          {next && <Link className="rounded-lg border border-line px-3 py-1.5 hover:border-line-2 hover:text-ink" href={`/snapshot/${next.date}`}>{next.date} →</Link>}
        </span>
      </nav>

      <h1 className="mt-6 text-3xl font-semibold tracking-tight md:text-4xl">CADD on {day(date)}</h1>
      <p className="mt-3 text-ink-2">
        Collected {utcTime(s.collectedAt)} by collector v{s.collector.version} (<span className="font-mono text-xs">{s.collector.gitSha.slice(0, 7)}</span>).
      </p>

      <dl className="mt-8 grid gap-4 md:grid-cols-3">
        {[
          ['Total supply', `${two(total)} CADD`, prev ? `${signedInt(total - num(prev.supply.total.value))} vs ${prev.date}` : 'First snapshot'],
          ['Implied value per CADD', `C$${four(peg)}`, `${signed(bps(peg))} bps on Base · USD/CAD ${s.peg.fx.usdcad} (${s.peg.fx.observationDate})`],
          ['Validation', failed.some((c) => c.blocking) ? 'Blocked' : 'Passed', failed.length ? `${failed.length} non-blocking note${failed.length > 1 ? 's' : ''}` : 'All checks passed'],
        ].map(([k, v, sub]) => (
          <div key={k} className="card p-5">
            <dt className="text-sm text-ink-2">{k}</dt>
            <dd className="tnum mt-2 text-2xl font-semibold">{v}</dd>
            <dd className="mt-2 text-sm text-ink-3">{sub}</dd>
          </div>
        ))}
      </dl>

      <h2 className="mt-12 text-xl font-semibold">Supply by chain</h2>
      <div className="mt-4">
        <Table caption={`CADD supply by chain on ${date}`} head={['Chain', 'Supply', 'Read at', 'RPCs']}>
          {chains.map((c) => (
            <tr key={c.chain}>
              <th scope="row" className="px-5 py-3.5 font-medium"><span className="flex items-center gap-2.5"><ChainDot chain={c.chain} />{c.chainName}</span></th>
              <td className="tnum px-5 py-3.5 text-right">{two(num(c.value))}</td>
              <td className="px-5 py-3.5"><Receipt chain={c.chain} anchor={c.anchor} /></td>
              <td className="px-5 py-3.5 font-mono text-xs text-ink-3">
                {c.crossChecked ? '2 RPCs agree' : '1 RPC'}: {c.sources.map((x) => (x.ok ? x.rpcHost : `${x.rpcHost} (no answer)`)).join(', ')}
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {failed.length > 0 && (
        <>
          <h2 className="mt-12 text-xl font-semibold">Validation notes</h2>
          <ul className="mt-4 space-y-3">
            {failed.map((c) => (
              <li key={c.name} className="card p-4 text-sm">
                <span className="font-mono text-xs text-ink-3">{c.name}{c.blocking ? ' · blocking' : ' · non-blocking'}</span>
                <p className="mt-1 text-ink-2 [overflow-wrap:anywhere]">{c.detail}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      {s.validation.allowJumpReason && (
        <p className="card mt-4 p-4 text-sm text-ink-2"><span className="font-medium text-ink">Accepted supply change: </span>{s.validation.allowJumpReason}</p>
      )}

      <div className="card mt-12 flex flex-wrap items-center gap-3 p-5">
        <p className="w-full font-mono text-[12.5px] text-ink-2 md:w-auto md:flex-1">{citation}</p>
        <CopyButton text={citation} label="Copy citation" />
        <a href={`/data/snapshots/${date}.json`} className="inline-flex min-h-9 items-center rounded-lg border border-line px-3 text-sm text-ink-2 hover:text-ink">Full JSON</a>
      </div>
    </article>
  );
}
