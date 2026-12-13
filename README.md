# Token Radar v6

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/dita-nih/token-radar-v6/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/dita-nih/token-radar-v6/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

![walk-forward median miss](https://img.shields.io/badge/walk--forward%20median%20miss-x2.09-amber)
![odds AUC](https://img.shields.io/badge/odds%20AUC-0.800-blue)
![self-check](https://img.shields.io/badge/self--check-10%2F10-green)
![license](https://img.shields.io/badge/license-MIT-lightgrey)

A token launch radar for make.fun's `token-radar-01` bounty. It reads the
sealed snapshot (758 protocols, as of 2026-11-14), fits two models from the
snapshot's own figures, and ranks every pre-token protocol by implied
value = fitted token size × fitted launch odds. Every row carries a
costed farm plan with a FARM / MARGINAL / WAIT verdict and an exit rule.

## Headline evidence (all held-out, on the sealed snapshot)

- **Value model:** `log10(mcap) = 4.575 + 0.317 × log10(TVL)`, an L1
  (median) size curve on 92 genuine launches. Walk-forward median miss
  **×2.09** vs ×4.50 for the naive size-ratio baseline; rolling
  walk-forward ×2.18 vs ×3.91; LOO ×3.84. Every candidate term (shrunk
  category offsets, chain count, age, 7-day change, a slug-length
  placebo, and the Huber loss) had to pass **both** a repeated 5-fold
  split and the walk-forward split to be kept — all failed at least one,
  so only the slope survived. The 80% conformal range is ×11.79 wide
  and covered 86% of the walk-forward test slice.
- **Launch odds:** ridge logistic model on 504 peer protocols (301
  launched) with peer-record features (category, listing-cohort and
  nearest-peer launch rates), age effects and size. Repeated 10-fold CV
  **AUC 0.800, Brier 0.177**; walk-forward AUC 0.717. Conformal 80%
  prediction sets cover 80.1% at an average set size of 1.15.
- **Board:** 190 rows — 187 ranked + the 2 watchlist chains flagged at
  $1 for coverage. All 758 protocols accounted: 416 record a token, 187
  ranked, 155 set aside with named reasons (token-product categories,
  versioned deployments, wrapped/staked and exchange products by name,
  stablecoin products). Watchlist coverage 40/40.
- **Farm plans:** $10,000 reference position; 12% of implied value to
  farmers, split pro-rata against an estimated crowd
  (1,500 + 5,000·√(TVL/$100M), capped at 40,000, averaging $4,000);
  per-chain gas, 3 h of weekly monitoring, and a 4.3% T-bill hurdle over
  90 days. Verdict by net $/active hour: FARM ≥ $20, MARGINAL ≥ $6,
  else WAIT (odds under 10% always WAIT). Rewards shown at $1k/$10k/$25k
  capital tiers.
- **Ranges:** bootstrap rank and value ranges (160 seeded resamples) on
  every row, widened to contain the point estimate.
- **Self-check 10/10** at runtime: ranks, monotonic value, watchlist
  40/40, 758 accounting, farm-step shape, offline page, top-40
  cleanliness, range validity, determinism guard, dossier fit.

Top 5: Veda $21.4M · Steakhouse Financial $20.0M · Sentora Curator
$17.8M · Defi Saver Asset Management $16.6M · Polymarket International
$15.7M.

## Reproduce

```sh
node main.ts --input /input/snapshot.json --output out
node dev/verify.mjs out /input/snapshot.json
```

Node 22 standard library only; no install, no network. Deterministic:
two runs write byte-identical board, dashboard data and dossier
(verified). Runtime ≈ 8 s.

## Files

- `main.ts` — entrypoint: fits, ranks, writes board/dashboard/dossier
- `lib/model.ts` — classification, size curve + two-test term gate,
  launch odds, conformal ranges, bootstrap
- `lib/farm.ts` — costed farm plans and pro-rata economics
- `vendor/makefun-board.ts` — make.fun's dossier library, as shipped
- `dashboard/` — the offline page (cover evidence, board, detail, filters)
- `screenshots/` — board, detail and filtered views at 1440×900
- `dev/verify.mjs` — offline gate and consistency checks (19 checks)

Dollar values are order-of-magnitude estimates with stated ranges, not
forecasts. "Records no token" means the snapshot record carries none.
