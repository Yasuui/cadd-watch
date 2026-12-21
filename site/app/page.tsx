import Link from 'next/link';
import { PegChart } from '@/components/peg-chart';
import { SupplyChart } from '@/components/supply-chart';
import { Freshness } from '@/components/freshness';
import { CopyButton } from '@/components/copy-button';
import { ChainDot, Delta, Receipt, Section, Stat, Table } from '@/components/ui';
import { CHAINS, CHAIN_ORDER, COLAB_URL, REPO_URL, blobUrl, buildSeries, latest, loadSnapshots, missingDays, num, previous } from '@/lib/data';
import { bps, compact, day, dayShort, four, int, pct, shortAddr, signed, two } from '@/lib/format';
import { SITE_DESCRIPTION, SITE_NAME, siteUrl } from '@/lib/site';

export default function Home() {
  const s = latest();
  const prev = previous(s.date);
  const series = buildSeries();
  const gaps = missingDays(series);
  const reconCount = series.filter((p) => p.reconstructed).length;
  const total = num(s.supply.total.value);
  const prevTotal = prev ? num(prev.supply.total.value) : null;
  const chains = [...s.supply.chains].sort((a, b) => num(b.value) - num(a.value));
  const pegBase = num(s.peg.primary.impliedCadPerCadd);
  const pegEth = num(s.peg.secondary.impliedCadPerCadd);
  const pools = [...s.liquidity.pools].sort((a, b) => num(b.caddHeld.value) - num(a.caddHeld.value));
  const poolCadd = pools.reduce((a, p) => a + num(p.caddHeld.value), 0);
  const peg30 = series.slice(-30).map((p) => bps(p.pegBase)).sort((a, b) => a - b);
  const mid = Math.floor(peg30.length / 2);
  const pegMedian = peg30.length === 0 ? 0 : peg30.length % 2 ? peg30[mid]! : (peg30[mid - 1]! + peg30[mid]!) / 2;

  const trackerRows = series.filter((p) => p.defillama != null || p.dia != null).slice().reverse();
  const worst = series
    .filter((p) => p.defillama != null)
    .reduce<{ date: string; gap: number; onchain: number; tracked: number } | null>((w, p) => {
      const gap = (p.total - p.defillama!) / p.total;
      return !w || gap > w.gap ? { date: p.date, gap, onchain: p.total, tracked: p.defillama! } : w;
    }, null);

  const url = siteUrl();
  const citation = `CADD Watch (${day(s.date)}). CADD supply ${int(total)} across ${s.supply.chains.length} chains, read on-chain at pinned blocks. ${url}/snapshot/${s.date}`;
  const report = s.issuerDisclosures.dailyReserveReport;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Dataset',
        name: `${SITE_NAME}: daily on-chain record of CADD`,
        description: SITE_DESCRIPTION,
        url,
        license: 'https://creativecommons.org/licenses/by/4.0/',
        creator: { '@type': 'Person', name: 'Yonis Diriye', url: 'https://diriye.ca' },
        temporalCoverage: `${series[0]!.date}/${s.date}`,
        dateModified: s.collectedAt,
        isAccessibleForFree: true,
        distribution: [
          { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${url}/data/latest.json` },
          { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${url}/data/history.json` },
          { '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: `${url}/data/history.csv` },
        ],
      },
      {
        '@type': 'FAQPage',
        mainEntity: faqs.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
      },
    ],
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />

      {/* Hero: the answer first, then the proof, then the two actions people come for (cite, download). */}
      <section className="mx-auto max-w-6xl px-5 pt-12 md:pt-16">
        <div className="rise flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <Freshness collectedAt={s.collectedAt} />
        </div>
        <h1 className="rise mt-5 max-w-3xl text-[34px] font-semibold leading-[1.08] tracking-tight md:text-[52px]">
          How much CADD exists, where it lives, and whether it holds C$1.
        </h1>
        <p className="rise mt-5 max-w-[62ch] text-lg text-ink-2">
          A daily, block-pinned record of Canada&apos;s CAD-backed stablecoin. Every figure is read straight from the chain, checked
          against a second independent RPC whenever one responds, and linked to the block it came from.
        </p>
        <div className="rise mt-7 flex flex-wrap gap-3">
          <a href="/data/latest.json" className="inline-flex min-h-11 items-center rounded-xl bg-ink px-4 font-medium text-bg transition-transform hover:bg-accent active:scale-[0.98] motion-reduce:active:scale-100">
            Today&apos;s data (JSON)
          </a>
          <a href="#data" className="inline-flex min-h-11 items-center rounded-xl border border-line-2 px-4 font-medium transition-colors hover:border-ink-3">
            Cite or download history
          </a>
        </div>

        <div className="mt-10 grid gap-4 md:grid-cols-3">
          <Stat
            label="Total CADD supply"
            value={compact(total)}
            unit="CADD"
            sub={
              <span className="flex flex-wrap gap-x-2">
                <span className="tnum text-ink">{two(total)}</span>
                {prevTotal != null && prev && (
                  <span>
                    <Delta value={total - prevTotal} /> <span className="text-ink-3">since {dayShort(prev.date)}</span>
                  </span>
                )}
              </span>
            }
            receipt={<span className="receipt">Sum of {s.supply.chains.length} chains · {s.supply.chains.filter((c) => c.crossChecked).length} of {s.supply.chains.length} confirmed by two RPCs</span>}
          />
          <Stat
            label="Implied value per CADD"
            value={`C$${four(pegBase)}`}
            sub={
              <span>
                <span className="tnum text-ink">{signed(bps(pegBase))} bps</span> from C$1 on Base · Ethereum sale quote{' '}
                <span className="tnum">C${four(pegEth)}</span>
              </span>
            }
            receipt={<Receipt chain="base" anchor={s.peg.primary.anchor} extra={`USD/CAD ${s.peg.fx.usdcad}`} />}
          />
          <Stat
            label="CADD held in tracked pools"
            value={compact(poolCadd)}
            unit="CADD"
            sub={<span>{pools.length} pools on Base, Ethereum and Solana · {(poolCadd / total * 100).toFixed(1)}% of supply</span>}
            receipt={<span className="receipt">balanceOf(pool) at the same blocks as supply</span>}
          />
        </div>
      </section>

      <Section
        id="supply"
        eyebrow="Supply"
        title={`${compact(total)} CADD across ${s.supply.chains.length} chains, ${int(num(chains[0]!.value) / total * 100)}% of it on ${chains[0]!.chainName}`}
        lede={
          <p>
            Daily totals from {day(series[0]!.date)}. Hatched bands are days with no validated snapshot
            {gaps.length ? ` (${gaps.length} so far)` : ''}. The collector stops when two RPCs disagree; when only one responds it records that reading and flags it as single-source.
            {reconCount ? ` ${reconCount} days the collector missed were reconstructed later from archive state at their scheduled time, cross-checked on two RPCs; they are striped on the chart and marked in the table.` : ''}
          </p>
        }
      >
        <div className="card p-4 md:p-6">
          <SupplyChart
            points={series.map((p) => ({ date: p.date, total: p.total, chains: p.chains, reconstructed: p.reconstructed }))}
            chains={CHAIN_ORDER.map((id) => ({ id, name: CHAINS[id].name, color: CHAINS[id].color }))}
          />
        </div>
        <div className="mt-4">
          <Table caption="CADD supply by chain at the latest snapshot" head={['Chain', 'Supply', 'Share', 'Token contract', 'Read at']}>
            {chains.map((c) => {
              const tokenHref = CHAINS[c.chain].token?.(c.token);
              return (
                <tr key={c.chain}>
                  <th scope="row" className="px-5 py-3.5 font-medium">
                    <span className="flex items-center gap-2.5"><ChainDot chain={c.chain} />{c.chainName}</span>
                  </th>
                  <td className="tnum px-5 py-3.5 text-right">{two(num(c.value))}</td>
                  <td className="tnum px-5 py-3.5 text-right text-ink-2">{(num(c.value) / total * 100).toFixed(2)}%</td>
                  <td className="px-5 py-3.5 font-mono text-xs text-ink-2">
                    {tokenHref ? <a className="link" href={tokenHref}>{shortAddr(c.token)}</a> : shortAddr(c.token)}
                  </td>
                  <td className="px-5 py-3.5"><Receipt chain={c.chain} anchor={c.anchor} extra={c.crossChecked ? '2 RPCs agree' : '1 RPC'} /></td>
                </tr>
              );
            })}
          </Table>
          <details className="group mt-3 text-sm text-ink-2">
            <summary className="cursor-pointer select-none py-2 hover:text-ink">Daily values as a table</summary>
            <div className="mt-2">
              <Table caption="Daily CADD supply by chain" head={['Date (UTC)', ...CHAIN_ORDER.map((c) => `${CHAINS[c].name} supply`), 'Total supply']}>
                {[...series].reverse().map((p) => (
                  <tr key={p.date}>
                    <th scope="row" className="px-5 py-2.5 font-normal">
                      {p.reconstructed ? (
                        <span className="flex items-center gap-2">
                          <a className="link" href={blobUrl(`data/backfill/${p.date}.json`)}>{p.date}</a>
                          <span className="rounded border border-line-2 px-1.5 font-mono text-[10px] uppercase tracking-wide text-ink-3">reconstructed</span>
                        </span>
                      ) : (
                        <Link className="link" href={`/snapshot/${p.date}`}>{p.date}</Link>
                      )}
                    </th>
                    {CHAIN_ORDER.map((c) => <td key={c} className="tnum px-5 py-2.5 text-right">{int(p.chains[c])}</td>)}
                    <td className="tnum px-5 py-2.5 text-right font-medium">{int(p.total)}</td>
                  </tr>
                ))}
              </Table>
            </div>
          </details>
        </div>
      </Section>

      <Section
        id="peg"
        eyebrow="Peg"
        title={`Median ${signed(pegMedian)} bps from C$1 over the last ${Math.min(30, series.length)} days`}
        lede={
          <p>
            CADD trades against USD stablecoins, so its USD price (about {two(num(s.peg.primary.usdcPerCadd))}) looks like a depeg until it is
            converted. We multiply each on-chain price by the Bank of Canada&apos;s daily USD/CAD rate. This is a market price from DEX pools,
            not the redemption value the issuer pays.
          </p>
        }
      >
        <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
          <div className="card flex flex-col justify-center p-4 md:p-6">
            <PegChart points={series.map((p) => ({ date: p.date, base: bps(p.pegBase), eth: bps(p.pegEth) }))} />
          </div>
          <div className="card flex flex-col gap-5 p-5 text-sm">
            <div>
              <p className="flex items-center gap-2 text-ink-2"><span className="h-0.5 w-3 rounded" style={{ background: 'var(--chain-base)' }} />Base pool spot</p>
              <p className="tnum mt-1 text-2xl font-semibold">C${four(pegBase)}</p>
              <Receipt chain="base" anchor={s.peg.primary.anchor} />
            </div>
            <div>
              <p className="flex items-center gap-2 text-ink-2"><span className="h-0.5 w-3 rounded" style={{ background: 'var(--chain-ethereum)' }} />Ethereum Curve, selling 1,000 CADD</p>
              <p className="tnum mt-1 text-2xl font-semibold">C${four(pegEth)}</p>
              <Receipt chain="ethereum" anchor={s.peg.secondary.anchor} extra="fee and price impact included" />
            </div>
            <div className="mt-auto border-t border-line pt-4 text-ink-2">
              USD/CAD <span className="tnum text-ink">{s.peg.fx.usdcad}</span>, Bank of Canada daily average for {day(s.peg.fx.observationDate)}.{' '}
              <a className="link" href={s.peg.fx.source}>Source</a>
            </div>
          </div>
        </div>
      </Section>

      <Section
        id="liquidity"
        eyebrow="Liquidity"
        title={`${compact(poolCadd)} CADD sits in ${pools.length} public pools`}
        lede={<p>How much CADD you could swap on-chain without going through an exchange. Balances are each pool&apos;s token holdings at the snapshot block, including uncollected fees.</p>}
      >
        <Table caption="CADD liquidity pools" head={['Pool', 'CADD held', 'Paired asset held', 'Read at']}>
          {pools.map((p) => {
            const href = CHAINS[p.chain].token ? CHAINS[p.chain].token!(p.pool).replace('/token/', '/address/').replace('solscan.io/address', 'solscan.io/account') : undefined;
            return (
              <tr key={p.pool}>
                <th scope="row" className="px-5 py-3.5 font-medium">
                  <span className="flex items-center gap-2.5"><ChainDot chain={p.chain} />{p.label.replace(/ \(factory [^)]*\)$/, '')}</span>
                  {href && <a className="receipt ml-5 block pt-1" href={href}>{shortAddr(p.pool)}</a>}
                </th>
                <td className="tnum px-5 py-3.5 text-right">{int(num(p.caddHeld.value))}</td>
                <td className="tnum px-5 py-3.5 text-right text-ink-2">{int(num(p.quoteHeld.value))} {p.quoteHeld.symbol}</td>
                <td className="px-5 py-3.5"><Receipt chain={p.chain} anchor={p.anchor} /></td>
              </tr>
            );
          })}
        </Table>
      </Section>

      <Section
        id="trackers"
        eyebrow="Tracker accuracy"
        title={worst && worst.gap > 0.05 ? `Public trackers missed up to ${int(worst.gap * 100)}% of CADD` : 'Public trackers vs the chain'}
        lede={
          worst && worst.gap > 0.05 ? (
            <p>
              On {day(worst.date)} the chain held {compact(worst.onchain)} CADD while DefiLlama reported {compact(worst.tracked)}: supply had moved to a
              chain the tracker did not index yet. Anyone charting tracker data saw a crash that did not happen. We record both, side by side, every day.
            </p>
          ) : (
            <p>We record what DefiLlama and DIA report next to the on-chain figure every day, so a tracker error is visible on the day it happens.</p>
          )
        }
      >
        <Table caption="On-chain supply compared with public trackers" head={['Date (UTC)', 'On-chain', 'DefiLlama', 'Gap', 'DIA', 'Gap']}>
          {trackerRows.map((p) => {
            const g1 = p.defillama != null ? (p.defillama - p.total) / p.total : null;
            const g2 = p.dia != null ? (p.dia - p.total) / p.total : null;
            const tone = (g: number | null) => (g == null ? '' : Math.abs(g) > 0.05 ? 'text-bad' : Math.abs(g) > 0.005 ? 'text-warn' : 'text-ink-3');
            return (
              <tr key={p.date}>
                <th scope="row" className="px-5 py-2.5 font-normal"><Link className="link" href={`/snapshot/${p.date}`}>{p.date}</Link></th>
                <td className="tnum px-5 py-2.5 text-right font-medium">{int(p.total)}</td>
                <td className="tnum px-5 py-2.5 text-right">{p.defillama != null ? int(p.defillama) : '—'}</td>
                <td className={`tnum px-5 py-2.5 text-right ${tone(g1)}`}>{g1 != null ? pct(g1) : '—'}</td>
                <td className="tnum px-5 py-2.5 text-right">{p.dia != null ? int(p.dia) : '—'}</td>
                <td className={`tnum px-5 py-2.5 text-right ${tone(g2)}`}>{g2 != null ? pct(g2) : '—'}</td>
              </tr>
            );
          })}
        </Table>
        <p className="mt-3 text-sm text-ink-3">DIA timestamps can trail the snapshot by several hours, so small DIA gaps on fast-growth days are timing, not error.</p>
      </Section>

      <Section id="data" eyebrow="Open data" title="Cite it, download it, or rerun it yourself" lede={<p>No keys, no sign-up, CORS open. Licensed CC BY 4.0: credit &ldquo;CADD Watch&rdquo; with a link.</p>}>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="card p-5 md:p-6">
            <h3 className="font-medium">Endpoints</h3>
            <ul className="mt-4 divide-y divide-line/70 text-sm">
              {[
                ['/data/latest.json', 'Latest full snapshot, every field the collector records'],
                ['/data/history.json', 'One row per day: supply by chain, peg, trackers'],
                ['/data/history.csv', 'The same daily history as CSV'],
                [`/data/snapshots/${s.date}.json`, 'Any day’s full snapshot by date'],
              ].map(([path, what]) => (
                <li key={path} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                  <a className="font-mono text-[13px] text-ink link" href={path}>{path}</a>
                  <span className="w-full text-ink-2 md:w-auto md:flex-1">{what}</span>
                  <CopyButton text={`${url}${path}`} label="Copy URL" />
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-4">
            <div className="card p-5 md:p-6">
              <h3 className="font-medium">Cite this snapshot</h3>
              <p className="mt-3 rounded-[var(--radius-inner)] border border-line bg-bg/60 p-3 font-mono text-[12.5px] leading-relaxed text-ink-2">{citation}</p>
              <div className="mt-3"><CopyButton text={citation} label="Copy citation" /></div>
            </div>
            <div className="card flex flex-wrap items-center gap-4 p-5 md:p-6">
              <div className="flex-1">
                <h3 className="font-medium">Rerun the analysis</h3>
                <p className="mt-1 text-sm text-ink-2">The Colab notebook rebuilds every chart from these files on a free CPU runtime.</p>
              </div>
              <a href={COLAB_URL} className="inline-flex min-h-10 items-center rounded-lg border border-line-2 px-3 text-sm font-medium hover:border-ink-3">Open in Colab</a>
              <a href={REPO_URL} className="inline-flex min-h-10 items-center rounded-lg border border-line px-3 text-sm text-ink-2 hover:text-ink">Collector source</a>
            </div>
          </div>
        </div>
        {report.status === 'ok' && (
          <div className="card mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 p-5 text-sm">
            <span className="font-medium">Issuer reserve report</span>
            <span className="text-ink-2">Latest daily report from CAD Digital, archived by hash. The issuer states these reports are not independently audited.</span>
            <span className="ml-auto flex gap-4">
              <a className="link" href={report.viewUrl}>Issuer copy</a>
              {report.archivedPath && <a className="link" href={blobUrl(report.archivedPath)}>Archived copy</a>}
            </span>
            {report.sha256 && <span className="receipt w-full break-all">sha256 {report.sha256}</span>}
          </div>
        )}
      </Section>

      <Section id="method" eyebrow="Method" title="How each number is produced">
        <div className="grid gap-x-10 gap-y-8 md:grid-cols-2">
          {faqs.map(([q, a]) => (
            <div key={q}>
              <h3 className="font-medium">{q}</h3>
              <p className="mt-2 max-w-[62ch] text-ink-2">{a}</p>
            </div>
          ))}
        </div>
        <div className="mt-12">
          <h3 className="text-sm font-medium text-ink-2">Archive</h3>
          <ul className="mt-3 flex flex-wrap gap-2">
            {[...loadSnapshots()].reverse().map((x) => (
              <li key={x.date}>
                <Link href={`/snapshot/${x.date}`} className="tnum inline-flex min-h-9 items-center rounded-lg border border-line px-3 font-mono text-xs text-ink-2 hover:border-line-2 hover:text-ink">
                  {x.date}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </Section>
    </>
  );
}

const faqs: [string, string][] = [
  ['What is CADD?', 'CADD is a payment stablecoin backed 1:1 by Canadian dollars, issued by Tetra Trust Company through its agent CAD Digital Inc. It runs on Tempo, Base, Ethereum, Solana and Arc. Contract addresses here come only from the issuer’s supported-blockchains page and are checked on-chain.'],
  ['How is supply measured?', 'Every day at about 22:45 UTC the collector calls totalSupply() on each EVM chain and reads the mint supply on Solana at a pinned block. Each value is read from two independent RPCs; if they disagree the day is not recorded. If one RPC is down, the other’s reading is kept and marked single-source, and the table shows it as “1 RPC”. The total is the exact sum of the five chains.'],
  ['Why does the peg use the Bank of Canada rate?', 'On-chain pools price CADD in USD stablecoins. Multiplying by the Bank of Canada’s published USD/CAD daily average gives the value in Canadian dollars, which is what the peg promises. We assume 1 USDC equals 1 USD.'],
  ['Why are some days missing?', 'The collector refuses to save a day when two responding RPCs disagree or when supply jumps past a safety limit without a recorded, verified reason. A missing day is shown as a gap, never filled in.'],
  ['Is this affiliated with the issuer or Wealthsimple?', 'No. CADD Watch is an independent public record built from open blockchain data and public disclosures. It is not investment advice.'],
  ['How often does the site update?', 'Each daily snapshot is committed to the public GitHub repository, and every commit rebuilds this site. The status at the top shows how long ago the latest collection ran.'],
];
