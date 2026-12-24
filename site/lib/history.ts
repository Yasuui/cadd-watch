import 'server-only';
import { CHAIN_ORDER, buildSeries, loadSnapshots } from './data';

/** One row per day. Onchain and peg values are the snapshot's exact decimal strings; tracker totals are rounded floats. */
export function historyRows() {
  const series = new Map(buildSeries().map((p) => [p.date, p]));
  return loadSnapshots().map((s) => ({
    date: s.date,
    total: s.supply.total.value,
    ...Object.fromEntries(CHAIN_ORDER.map((id) => [id, s.supply.chains.find((c) => c.chain === id)?.value ?? null])),
    peg_base_cad: s.peg.primary.impliedCadPerCadd,
    peg_ethereum_cad: s.peg.secondary.impliedCadPerCadd,
    defillama_total: series.get(s.date)?.defillama ?? null,
    dia_total: series.get(s.date)?.dia ?? null,
  }));
}
