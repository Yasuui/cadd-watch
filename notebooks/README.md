# Analysis notebook

[![Open in Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/Yasuui/cadd-watch/blob/main/notebooks/cadd_watch.ipynb)

`cadd_watch.ipynb` is the analysis layer on top of the daily collector. The collector records what is on-chain. The notebook explains it: where the supply sits, how the peg holds in CAD terms, how CADD compares with other CAD stablecoins, and where public trackers disagree with the chain.

It runs on a CPU runtime in Colab, needs no API keys, and writes CSV, JSON, PNG and a paste-ready `key_numbers.md` to `cadd_watch_out/`.

## Sources

| Data | Source |
|---|---|
| On-chain supply (source of truth) | `data/snapshots/*.json` in this repo, read through the GitHub API |
| Tracker supply by chain | DefiLlama `/stablecoin/387` |
| CADD price in USD | DefiLlama coins API (`coingecko:cad-digital`) |
| USD/CAD | Bank of Canada Valet `FXUSDCAD` |
| Other CAD stablecoins | DefiLlama stablecoin list, `pegType == peggedCAD` |

The GitHub read only works while this repository is public. If it is private, the notebook skips the on-chain comparison and says so. Set `SNAPSHOT_DIR` to a local checkout of `data/snapshots` to run it against private data.

## What it found (Dec 19, 2026)

![CADD supply by chain](charts/cadd_supply_by_chain.png)

- DefiLlama missed up to 28% of CADD supply in early December. On Dec 4 the chain held 24.93M CADD while the tracker showed 17.93M, because the tracker did not index Tempo until Dec 9. The tracker's Dec 5 drop of 65% was supply moving from Base to Tempo, not redemptions.
- Since Dec 14 the tracker and the chain agree within 1%, and to within a few CADD on most days.
- The 30-day median peg is −7 bps in CAD terms (market price, not redemption value).

![CADD peg](charts/cadd_peg_bps.png)
![CAD stablecoin share](charts/cad_stablecoin_share.png)

## Offline runs

```bash
CADD_FIXTURES=/path/to/saved/responses CADD_SNAPSHOT_DIR=data/snapshots jupyter nbconvert --execute notebooks/cadd_watch.ipynb
```

`CADD_FIXTURES` can point straight at an online run's `cadd_watch_out/raw/` folder. The loader accepts plain names (`llama_387.json`) or dated ones (`llama_387_2026-12-19.json`) and uses the newest date.
