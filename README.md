# CADD Watch

A daily, append-only record of [CADD](https://tetradg.com/legal/supported-blockchains), a Canadian-dollar stablecoin: how much exists on each of five chains, and whether it is worth C$1.

**[Live dashboard](https://cadd-watch.vercel.app)** · [Latest snapshot (JSON)](https://cadd-watch.vercel.app/data/latest.json) · [History (CSV)](https://cadd-watch.vercel.app/data/history.csv) · [Colab notebook](https://colab.research.google.com/github/Yasuui/cadd-watch/blob/main/notebooks/cadd_watch.ipynb)

[![daily-snapshot](https://github.com/Yasuui/cadd-watch/actions/workflows/snapshot.yml/badge.svg)](https://github.com/Yasuui/cadd-watch/actions/workflows/snapshot.yml) [![ci](https://github.com/Yasuui/cadd-watch/actions/workflows/ci.yml/badge.svg)](https://github.com/Yasuui/cadd-watch/actions/workflows/ci.yml) [![last snapshot](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fcadd-watch.vercel.app%2Fdata%2Flatest.json&query=%24.date&label=last%20snapshot&color=2F5BEA)](https://cadd-watch.vercel.app)

## Why it exists

Public trackers get this token wrong when supply moves. On 2026-12-03 there were 24.93M CADD onchain and DefiLlama showed 17.93M, because its per-chain list did not include Tempo, Solana or Arc. This repo keeps a record that can be checked instead: every onchain number carries its chain, block or slot, timestamp, source and method.

The hard part is not reading a number. It is knowing when not to publish one:

- One total spans four EVM chains and Solana, with 6 and 18 decimals and no shared clock.
- A free public RPC can lag, rate-limit or be wrong, and nobody is watching when the job runs.
- A saved day is never edited, so a bad value has to be stopped before it is written.

## How it works

```mermaid
flowchart LR
  A["GitHub Action<br/>daily"] --> B["Collector<br/>2 RPCs per chain"]
  B --> C{"Blocking<br/>checks pass?"}
  C -- no --> D["Nothing written<br/>job fails"]
  C -- yes --> E["data/snapshots/<br/>YYYY-MM-DD.json"]
  E --> F["Append-only guard<br/>commit to main"]
  F --> G["Vercel builds<br/>static site"]
```

1. For each EVM chain, the collector picks a block a few behind the head, requires both RPCs to report the same hash for it, and makes every call at that block. Solana has no reads at a past slot, so it compares finalized supply from two RPCs, the second at the same slot or later.
2. Amounts are parsed as `BigInt` and stored as exact decimal strings next to the raw integer. The total is an exact sum.
3. Blocking checks run: fresh blocks, raw integer matches value, total equals sum, supply did not jump, price inside 0.90 to 1.10 CAD.
4. The file is created with an exclusive write, checked by `scripts/check-append-only.sh`, and committed. The site in `site/` reads it at build time.

| Snapshot section | What | Source |
|---|---|---|
| `supply` | Supply on Ethereum, Base, Tempo, Arc and Solana, and the total | `totalSupply()`, Solana mint supply |
| `peg` | Implied CAD value per CADD | Base pool spot price and an Ethereum Curve quote for selling 1,000 CADD, times the Bank of Canada `FXUSDCAD` daily average |
| `liquidity` | Tokens held by 5 pools | Pool balances; pool tokens, and factory or program where there is one, are checked onchain |
| `trackers` | DefiLlama and DIA figures as reported | Stored apart, never mixed with onchain values |
| `issuerDisclosures` | The issuer's daily reserve report | PDF archived once per SHA-256 in `data/issuer/` |
| `validation` | Every check and its result | |

Contract addresses come from the issuer's page and were checked onchain. See [docs/verification/2026-11-09.md](docs/verification/2026-11-09.md).

## Design decisions and limits

- **What two agreeing RPCs prove.** That two endpoints run by different operators gave the same answer for the same block. This catches a lagging, forked or broken node. It is not a cryptographic proof. On Ethereum and Tempo one of the two is dRPC, which [routes to third-party and public nodes](https://drpc.org/docs/howitworks/overview), so a shared upstream cannot be ruled out.
- **Disagreement stops the day. Silence does not.** If one RPC is down, the other's value is saved with `crossChecked: false` and a warning. That happened for Ethereum on 2026-12-01 and 2026-12-03.
- **22 days are missing** (Nov 18 to 30, Dec 5 to 13, 2026). Supply grew from 4M to 27.5M CADD and the jump check stopped every run, until the change was accepted by hand on Dec 1 and the rule was changed on Dec 14. The check now lets a cross-checked move between chains through as a warning. A total that moves by more than 50% and 100,000 CADD since the last snapshot still waits for a person. Missing days are shown as gaps, never filled in.
- **The schedule is approximate.** The cron says 22:45 UTC. GitHub usually starts it 2 to 5 hours late, and in early December by most of a day, so most snapshots are read after midnight UTC, dated by that day, and use the previous business day's exchange rate. `collectedAt` and `fx.observationDate` record what happened. A UTC day in which no run starts is lost.
- **Chains are not read at one instant.** Blocks are within minutes of each other, so tokens moving between chains during a run could be counted twice or not at all.
- **All or nothing.** One chain or the Bank of Canada being unreachable costs the day, because a partial total would look like a real one. A price outside the band also stops the day, so a real depeg would need a code change to record.
- **Append-only is enforced by CI, not by GitHub.** The guard fails closed, pull requests are also checked with `main`'s copy of it, and each snapshot names the one before it. `main` has no branch protection, so an admin can still push past all of this. Git history would show it.
- **Implied value is not a redemption price.** It comes from small pools and assumes 1 USDC = 1 USD.

## Run it

Needs Node 24+ and pnpm. No keys, no build step.

```bash
pnpm install
pnpm verify:data              # recompute every published number from its raw integers, offline
pnpm typecheck && pnpm test
pnpm collect:dry              # print a snapshot, write nothing
cd site && npm ci && npm run dev
```

`pnpm collect` writes today's snapshot. It refuses if the file exists or the source has uncommitted changes. RPC overrides go in `.env` (see `.env.example`); only hostnames are written to snapshots.

## Operate it

**When `FAIL supply-jump` appears:** compare the logged values with the last snapshot and verify the change. To accept it, open **Actions → daily-snapshot → Run workflow** on `main` and put the evidence in `allow_jump_reason`. The reason is saved in the snapshot and shown on its page. Leave it blank to keep the limits on.

**Optional publish step:** if the repository variable `CADD_PUBLISH_ENDPOINT` is set, the workflow also sends a JSON archive there with a short-lived GitHub OIDC token. The live site does not use it.

| Path | Contents |
|---|---|
| `src/` | Collector, checks and offline verifier. One runtime dependency (`zod`) |
| `data/` | Immutable snapshots and archived issuer reports |
| `site/` | Next.js dashboard, one page per day, JSON and CSV endpoints |
| `notebooks/` | Colab analysis against public trackers and other CAD stablecoins |

Not collected yet: 24h DEX volume and holder counts.

## Licence

Code is [MIT](LICENSE). The snapshots and the site's data endpoints are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): reuse them for anything, with credit to "CADD Watch" and a link to https://cadd-watch.vercel.app. This does not cover material owned by others: the issuer's PDFs in `data/issuer/`, and the DefiLlama, DIA and Bank of Canada figures quoted in the snapshots, stay under their owners' terms.

Independent project, not affiliated with Tetra, CAD Digital or any chain. Data and method only, not investment advice.
