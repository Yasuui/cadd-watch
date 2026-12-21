import 'server-only';
import { CHAIN_ORDER, buildSeries } from './data';

export function historyRows() {
  return buildSeries().map((p) => ({
    date: p.date,
    source: p.reconstructed ? 'reconstructed' : 'recorded',
    total: p.total,
    ...Object.fromEntries(CHAIN_ORDER.map((c) => [c, p.chains[c]])),
    peg_base_cad: p.pegBase,
    peg_ethereum_cad: p.pegEth,
    defillama_total: p.defillama,
    dia_total: p.dia,
  }));
}
