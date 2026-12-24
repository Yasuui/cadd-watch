# cadd-watch

**[Live dashboard](https://cadd-watch.vercel.app)** · [Latest snapshot (JSON)](https://cadd-watch.vercel.app/data/latest.json) · [History (CSV)](https://cadd-watch.vercel.app/data/history.csv) · [Colab notebook](https://colab.research.google.com/github/Yasuui/cadd-watch/blob/main/notebooks/cadd_watch.ipynb)

[![daily-snapshot](https://github.com/Yasuui/cadd-watch/actions/workflows/snapshot.yml/badge.svg)](https://github.com/Yasuui/cadd-watch/actions/workflows/snapshot.yml) [![ci](https://github.com/Yasuui/cadd-watch/actions/workflows/ci.yml/badge.svg)](https://github.com/Yasuui/cadd-watch/actions/workflows/ci.yml) [![last snapshot](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fcadd-watch.vercel.app%2Fdata%2Flatest.json&query=%24.date&label=last%20snapshot&color=2F5BEA)](https://cadd-watch.vercel.app)

A citable, dated onchain baseline for CADD, the CAD stablecoin issued by Tetra Trust Company and administered by CAD Digital Inc. It keeps a daily record that starts on 2026-11-10.

Every number comes with its source, chain, block height or slot, timestamp and method. This is data and methodology only: no investment advice, no price predictions.

## What is collected daily

`data/snapshots/YYYY-MM-DD.json` (UTC date). Files are immutable: the collector refuses to overwrite one, and CI rejects any change or deletion under `data/`.

| Section | What | How |
|---|---|---|
| `supply` | `totalSupply` on Ethereum, Base, Tempo, Arc, plus Solana mint supply, and their exact sum | Raw JSON-RPC at a pinned block. Every value must be identical on two independent RPCs, at the same block hash for EVM chains |
| `liquidity` | CADD and quote tokens held by 5 verified pools | `balanceOf(pool)` for EVM pools, vault balances for the Orca pool. Pool tokens, factory and program are checked onchain |
| `peg` | Implied CAD value per CADD | Base CL pool spot price, plus an Ethereum Curve executable quote, multiplied by the Bank of Canada `FXUSDCAD` daily average |
| `trackers` | DefiLlama and DIA figures as they report them | Stored separately and never mixed with onchain values |
| `issuerDisclosures` | The issuer's daily reserve report PDF | SHA-256 recorded; bytes archived once per unique hash in `data/issuer/` |
| `validation` | Plausibility checks | Day-over-day supply jump (total, plus single-source chains), cross-chain shifts as warnings, peg band, anchor freshness, exact total, two-RPC agreement |

Contract addresses come only from the issuer's page (https://tetradg.com/legal/supported-blockchains), cross-checked onchain. See `docs/verification/2026-11-09.md`.

## Run

Requires Node 24+ (native TypeScript type stripping) and pnpm.

```bash
pnpm install
pnpm typecheck && pnpm test
pnpm collect:dry   # prints a snapshot, writes nothing
pnpm collect       # writes today's snapshot; refuses if the source tree is dirty or the file exists
```

RPC overrides are optional (see `.env.example`). Public endpoints are used by default. Only hostnames are ever written to snapshots.

`ALLOW_JUMP_REASON="..."` lets a run pass a large supply change on purpose. The reason is recorded in the snapshot.

## Automation

`.github/workflows/snapshot.yml` runs daily at 22:45 UTC, with a retry at 23:30 UTC. That is after the Bank of Canada publishes its daily rate. The workflow commits only new files under `data/` to `main`, behind `scripts/check-append-only.sh`. Code changes go through pull requests, where `ci.yml` runs typecheck, tests and the append-only check.

A per-chain change past the jump limits does not stop collection when two RPCs agreed on that chain's value: supply moving between chains (for example Base to Tempo) is recorded as a `supply-chain-shift` warning in the snapshot. The total, and any per-chain value read from only one RPC, still block.

If collection stops at `FAIL supply-jump`, compare the reported values with the last saved snapshot and verify the change. A scheduled retry uses the same baseline until a new snapshot succeeds. To accept a verified jump, open **Actions → daily-snapshot → Run workflow**, select `main`, and enter the evidence in `allow_jump_reason`. The collector records the reason in `validation.allowJumpReason` for the current UTC day. Scheduled runs and manual runs with a blank reason enforce the usual limits.

Publishing is optional. When the repository variable `CADD_PUBLISH_ENDPOINT` is set, the workflow sends a curated JSON archive to that HTTPS endpoint after a successful collection, authorized by a short-lived GitHub OIDC token (audience `cadd-watch-public-snapshots`). When it is unset, the publish job is skipped and the workflow passes on collection alone. A rejected update does not change the public feed. If collection already succeeded but publication failed, dispatch a blank-reason run on `main` to retry publication for today's existing snapshot. `node scripts/publish-snapshots.mjs --export feed.json` writes the same archive locally.

## Reconstructed days

Between 2026-11-18 and 2026-12-13 the supply-jump guard blocked every daily run while CADD moved quickly between chains, so those days were never recorded. `src/backfill.ts` rebuilds missing days without pretending they were recorded on the day:

- Each day is read at the last block at or before its scheduled time (22:45 UTC) from archive state, with the same block-hash and two-RPC agreement rule as the daily job. Most free public RPCs no longer serve past state, so when only one RPC answers the eth_call, a second RPC confirms the value another way: the earlier recorded supply plus every mint and burn (ERC-20 Transfer logs from or to the zero address) up to that block must equal it, and that log replay must reproduce the later recorded supply exactly. A supply value confirmed neither way blocks the day. A keyed archive endpoint can be added as a `BACKFILL_<CHAIN>_RPC_URLS` repository secret.
- Solana cannot be read at a past slot, so its supply is replayed from every successful transaction on the mint between the recorded snapshots on either side of the gap. The replay must reproduce the later recorded supply exactly, or nothing is written.
- Output goes to `data/backfill/YYYY-MM-DD.json` with `"kind": "reconstructed"`, the target time, the method and what could not be captured (Solana pool balances, tracker figures, the issuer's report for that day). Files in `data/snapshots/` are never touched.

```bash
pnpm backfill:dry   # prints every missing day, writes nothing
pnpm backfill       # writes data/backfill/ for days that pass every blocking check
```

`.github/workflows/backfill.yml` runs it on GitHub Actions and commits results to a `backfill/**` branch for review, never to `main`. The site stripes reconstructed days on the supply chart, marks them in the table and adds a `source` column to `history.csv` and `history.json`.

## Public site

`site/` is the public dashboard (Next.js, static). It reads `data/snapshots/` at build time, so every daily snapshot commit to `main` redeploys it on Vercel with no publish step. It serves `/data/latest.json`, `/data/history.json`, `/data/history.csv`, `/data/snapshots/YYYY-MM-DD.json` and a citable page per day at `/snapshot/YYYY-MM-DD`.

```bash
cd site && npm ci && npm run build   # Vercel: Root Directory = site
```

## Analysis notebook

[![Open in Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/Yasuui/cadd-watch/blob/main/notebooks/cadd_watch.ipynb)

`notebooks/cadd_watch.ipynb` reads the committed snapshots and compares them with public trackers, the CAD peg and other CAD stablecoins. It runs in Colab on CPU with no keys. See `notebooks/README.md`.

## Not yet included

- 24h DEX volume and holder concentration. These can be rebuilt from onchain history and are planned as Dune queries (`dune/`).
