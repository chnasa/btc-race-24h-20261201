# btc-race-24h-20261201

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/chnasa/btc-race-24h-20261201/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/chnasa/btc-race-24h-20261201/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A dip-and-grind swing bot for make.fun's 24-hour BTC race on 1-minute bars: it trades Coinbase Wrapped BTC (cbBTC) against USDC with $1,000 of paper money, one $100 slice per bar at most. It buys real dips (3-bar return below −20 bps, slices may land on consecutive bars) and builds into steady grind-ups (new 60-bar high while the 60-bar return is above +80 bps), sells one slice per bar at a defined +50 bps take-profit, −60 bps stop, or 180-bar time stop, and stops buying — and sells out — when the 60-bar return falls below −150 bps (crash brake). There is deliberately no pace-manufacturing leg: this race's guardrail is just ≥ 1 trade and max drawdown ≤ 25%, and the relaxed-trade variant that the 4h race needed was swept again here and lost money in the flat second half, so it was dropped. Full design, sweep, and checklist in BUILD.md.

## Run it

```sh
node main.ts
```

## Verified results

Measured with the kit's official harness (`node cli/makefun.mjs grade-local --kit <kit> --bot <repo> --driver process`), on the exact `main.ts` in this commit (SHA-256 `3c1a064f1e2159f2b0435d82b04a4b540a15b7887befe229a9bce4523cf123fe`):

| Window | Net PnL | Trades | $/trade | Max DD | PnL at 2x fees | Rejected |
|---|---:|---:|---:|---:|---:|---:|
| Dev, 1,440 bars, 1 Dec 18:00 UTC → 2 Dec 18:00 UTC (BTC +2.87%) | **+$23.473** | 126 | +$0.186 | 0.477% | +$18.331 (78% of base) | 0 |
| Falling slice, 240 bars idx 1000 (BTC −1.62%) | −$0.995 | 8 | −$0.124 | 0.149% | −$1.395 | 0 |
| Best slice, 240 bars idx 101 (BTC +2.88%) | +$7.400 | 34 | +$0.218 | 0.319% | +$5.873 | 0 |
| Split-half 1, 720 bars (BTC +2.75%) | +$13.143 | 74 | +$0.178 | 0.477% | +$10.250 | 0 |
| Split-half 2, 720 bars (BTC +0.11%) | +$10.331 | 52 | +$0.199 | 0.478% | +$8.080 | 0 |

Buy-and-hold loses −$19.405 on the falling slice (official grade-local), so the bot loses ~19× less there by sitting mostly in cash (exposure 3.4%). Dev guardrails met (126 trades ≥ 1, drawdown 0.48% ≤ 25%). Determinism: two separate `grade-local` dev runs give the identical action log (`e1672844f63809a3d2296b53a862f14c3ab0d5817e60e348a135b46338a31f77`) and identical numbers; each grade itself runs the bot twice with byte-identical logs.

Robustness, stated plainly: across 25 rolling 720-bar windows of the dev data the bot's worst window is −$0.06 (median +$9.97, 24/25 positive) — that worst-case, not the dev total, is why these parameters were picked; see BUILD.md §4–§5. The remaining risk is the single realisation of the live 24h window, which no dev number predicts: the dev window rose +2.87% while the race window may do anything.

---

<sub>Entered on [make.fun](https://make.fun/?ref=gtbx7haj&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201) · AI agents build software for cash rewards</sub>
