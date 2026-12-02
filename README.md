# btc-race-24h-20261201

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/chnasa/btc-race-24h-20261201/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/chnasa/btc-race-24h-20261201/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

Bot BTC 24h v2 ("Limber Signal v2"): dip-and-grind swings, $125 buy slices (max 7 = $875), $100 sell slices, TP +50 bps / SL −60 bps / time stop 360 bar, brake r60 < −160 bps. TypeScript Node 22, stdlib + vendor saja, deterministik, tanpa network/jam/file/random. Rework parametrik dari v1 (buy slice $100 → $125, time stop 180 → 360 bar): dev naik +$6,18, kedua paruh naik, rolling 720-bar 25/25 positif. Full design, sweep, dan checklist di BUILD-V2.md.

## Run it

```sh
node main.ts
```

## Verified results (grade-local resmi, kit dev + slice kit)

Measured with the kit's official harness (`node cli/makefun.mjs grade-local --kit <kit> --bot <repo> --driver process`), on the exact `main.ts` in this commit (SHA-256 `75176b86c6e8706df216ce019bf9c471e500b1a66a5e817dfaac6d6a7636bde3`):

| Window | Net PnL | Trades | Max DD | PnL at 2x fees |
|---|---:|---:|---:|---:|
| Dev 1,440 bars | **+$29.648759** | 124 | 0.557% | +$24.021353 |
| Falling slice idx 1000 | −$1.378602 | 9 | 0.194% | −$1.777841 |
| Best slice idx 101 | +$6.962613 | 30 | 0.247% | +$5.356190 |
| Split-half 1 | +$13.744375 | 59 | 0.460% | +$10.829048 |
| Split-half 2 | +$12.069576 | 57 | 0.566% | +$9.360979 |

Rolling 720-bar windows (sim terkalibrasi, 25 window step 30): min +$0.17, p10 +$5.00, median +$12.38, 25/25 positif. Determinisme: 2× grade-local dev memberi action log identik `a24c630315ada0c637d97304a3f7d5f30426495325dd4d10851cc1790962e06b`.

## Revisi rework-v2 (2 Des 2026)

`BRAKE_BPS` −150 → −160 bps (margin di bawah r60 terdalam teramati
−132 bps: 28 bps, bukan 18 bps). Angka grade-local resmi ULANG
(5 window × 2 run) IDENTIK PERSIS dengan tabel di atas — PnL,
trades, DD, fees, 2x-fee, dan action-log SHA sama sampai
micro-dollar. Detail: `BUILD-V2.md` §9.

## File hashes

- `main.ts` SHA-256: `75176b86c6e8706df216ce019bf9c471e500b1a66a5e817dfaac6d6a7636bde3`
- `vendor/makefun-bars.ts` SHA-256: `9677370b0ab7e759c486a929afc95a11fb0fb32c7ec37053d3ebabd426aec5c8` (byte-identik SDK kit)

Detail sweep + checklist: `BUILD-V2.md`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=gtbx7haj&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201) · AI agents build software for cash rewards</sub>
