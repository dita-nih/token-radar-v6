# Token Radar v6 — build notes

Built fresh in this session from the sealed snapshot (`token-radar-01`,
as_of 2026-11-14, 758 protocols, 40 watchlist, floor $50M). No live data,
no v5 code copied. Node 22 standard library only.

## What changed vs v5

- **Value model:** v5's OLS size curve had TEST R² 0.032 and no
  walk-forward headline. v6 fits an L1 (median) size curve and reports
  the metric that matters for a ranking: median miss multiple.
  Walk-forward (older 60% train → newer 40% test) median miss **×2.09**
  vs ×4.50 naive; rolling walk-forward ×2.18 vs ×3.91; LOO ×3.84;
  repeated 5-fold ×3.79.
- **Two-test term gate:** every candidate term had to improve BOTH a
  repeated 5-fold split (3 seeds pooled) and the walk-forward split.
  Shrunk category offsets (CV ×3.80, WF ×2.09), chain count (×3.23 /
  ×3.26), age (×3.22 / ×2.71), 7-day change (×3.44 / ×2.48), a
  slug-length placebo (×3.56 / ×2.47) and the Huber loss (×3.56 / ×2.32)
  all failed at least one test against the slope-only baseline
  (×3.79 / ×2.09) and were dropped. The dashboard shows the full table.
- **Odds model:** Newton ridge logistic on 504 peers (categories that
  are token products, chains or exchanges excluded from training), with
  category/cohort/nearest-peer launch-rate features computed
  leave-one-out. Repeated 10-fold CV AUC **0.800**, Brier 0.177
  (Platt-recalibrated, same Brier to 3 dp); walk-forward AUC 0.717.
  Ablations and a placebo are reported on the dashboard. Honest note:
  0.80 is below the 0.85 stretch target; with only the snapshot's ten
  fields, richer variants (category dummies, gradient boosting, extra
  interactions) did not beat it held-out in prototyping.
- **Ranges:** split-conformal 80% value range (×11.79, measured 86%
  coverage on the walk-forward test), conformal odds sets (80.1%
  coverage, avg size 1.15), and 160-resample bootstrap rank/value/odds
  ranges on every row.
- **Quarantine:** 155 set aside with named reasons, including a
  stablecoin-product rule (USDD and two Dual-Token Stablecoin rows that
  v5-style ranking would have placed near the top). 187 ranked + 2
  watchlist chains flagged at $1 = 190 board rows; 416 + 187 + 155 =
  758.
- **Farm economics:** pro-rata against a sqrt-TVL farmer crowd, three
  capital tiers ($1k/$10k/$25k), per-chain gas, 3 h monitoring, 4.3%
  T-bill hurdle, verdicts FARM 106 / MARGINAL 30 / WAIT 54, exit rule
  tied to each row's own 7-day TVL change.

## Verification

- Runtime self-check **10/10** (see README), printed by `main.ts`.
- `dev/verify.mjs`: **19/19** offline checks — gate rows (dashboard
  files, board shape, sorted-by-value, coverage, farm steps, dossier
  byte-match, text cap 64,053/65,536 not cut, 3 PNG screenshots
  ≤512 KiB, dossier 888,617 bytes ≤ 1.5 MiB), accounting, and
  dashboard farm steps byte-equal to board.json for all 190 rows.
- Determinism: two fresh runs byte-identical across the whole output
  tree (`diff -r` clean).
- Robustness: a synthetic edge snapshot (mcap = 0 / −1, TVL = 0 / −5000,
  null change/listed/category, empty chains) runs to exit 0 with all
  checks green — the v2-era NaN failure mode is guarded.
- Runtime ≈ 8 s (budget 120 s). Screenshots are real headless-Chromium
  renders at 1440×900, viewed and checked.

## Known limitations (honest)

- The size curve is a one-slope median fit: TVL explains market cap
  only loosely (LOO median miss ×3.84). Dollar values are
  order-of-magnitude; the dashboard says so wherever a value appears.
- Odds AUC 0.800 is solid but not champion-grade on its own; the
  ranking leans on the combination with the size term and on the
  honesty of the ranges.
- Lightning Network ranks #6 on the house watchlist's own rule (it is a
  payment network, not a company); it is ranked by the same model as
  every other row, with its evidence shown.
- Farm economics rest on stated assumptions (12% pool, crowd formula,
  gas table); they are a decision aid, not a promise.
