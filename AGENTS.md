# CADD Watch

A daily, append-only record of CADD supply on five chains. People cite these numbers, so a wrong one is worse than a missing one.

```bash
pnpm typecheck && pnpm test   # the collector
pnpm verify:data              # recomputes every published total
npm --prefix site run build   # the site
```

## Rules

- Never edit or delete anything in `data/snapshots/` or `data/issuer/`. `scripts/check-append-only.sh` fails the build if you do.
- Amounts are `bigint` until they are printed. Do not use floating point for supply.
- A value needs two independent RPCs that agree. When only one answers, keep the value and flag it. When they disagree, stop.
- Do not weaken a check in `src/validate.ts` to get a day published. Explain the change and add a test.
- Never print an RPC URL. It can hold a key.
- Merging to `main` publishes the site. The daily job in `.github/workflows/snapshot.yml` also commits there.
