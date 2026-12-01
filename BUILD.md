# BUILD — BTC race 24h (btc-race-24h-20261201-1800)

Builder report: what was designed, what was swept, what the official harness
measured, and the 10-item postmortem checklist with a yes/no per item.
Read with `main.ts` (SHA-256 `3c1a064f1e2159f2b0435d82b04a4b540a15b7887befe229a9bce4523cf123fe`)
and `README.md` (same commit content; no code change after the numbers below
except the header comment, itself re-graded to the identical action log).

## 1. Rencana (design from the winner, adapted — not copied — from the 4h bot)

Postmortem of the 29 Nov 4h race: winner "Azure Equinox" made 20 trades
(exactly the guardrail), +$0.322/trade, max DD 0.84%, a defined +0.8%
take-profit, dip-buy + brake. The 4h bot built from that (commit cf62516,
dip-buy 3-bar <−16 bps + grind-rider new-high 60-bar + TP +50/SL −60/
time-stop 180 + brake r60 <−150 bps, slice $100, pace-aware relaxed leg)
verified at dev +$18.66/138 trades/DD 0.904%. The 24h race of 30 Nov
(REVIEW.md) taught the other lesson that governs this build: a rewrite
claimed "behavior-identical" once traded 359× vs 101× — every code change
is re-graded here, without exception.

Design chosen for THIS race: **selective dip-and-grind swings, sliced
$100/order, one order per bar, NO pace leg** —

- DIP: 3-bar return < −20 bps → buy one $100 slice (max 10 slices =
  $1,000, buys may land on consecutive bars: 1-bar spacing swept best).
- GRIND: close makes a new 60-bar high while the 60-bar return is
  > +80 bps → buy one $100 slice. Trade generator for quiet grind-up
  stretches where dips never come.
- EXIT: sell one $100 slice per bar at average gain ≥ +50 bps (TP),
  ≤ −60 bps (stop), hold ≥ 180 bars (time stop), or when the brake fires.
- BRAKE: 60-bar return < −150 bps → no new buys, sell out one slice
  per bar.
- Sells use **ceiling division** so a slice is always worth ≥ $100 at the
  latest close (see §4: truncating division cost the old 24h bot 498
  rejections).
- No clock, no randomness, no network, no files; bigint math only.

Why no pace leg (the one deliberate break from the 4h bot): this race's
guardrail is just ≥ 1 trade and max DD ≤ 25% (RULES.txt Guardrails), not
the 20-trades-per-240-bars the 4h race demanded. The coordinator's plan
carried a "~120 trade pace target" over from the 4h race; the sweep
tested it on its merits and it FAILED on PnL (see §3, stage 3): every
pace-aware variant lost money in the flat second half and two broke the
1% drawdown gate. Manufacturing trades for a quota this race does not
have would burn the edge, so the leg was dropped, not kept.

## 2. What the data said (dev window, 1,440 bars, BTC +2.87%, max DD 1.94%)

- Dev: 1 Dec 18:00 UTC → 2 Dec 18:00 UTC, 1,440 one-minute bars, 0 gaps,
  cbBTC Orca Whirlpool. Close $58,777.82 → $60,463.23 (+2.867%).
- 1-min log-return sd 7.25 bps. Half 1 +2.747%, half 2 +0.106% (nearly
  flat) — the two halves are two different markets, which is what makes
  the split-half a real test here (unlike 30 Nov, where half 1 lost for
  every threshold).
- Worst 240-bar slice idx 1000 = −1.615%; best slice idx 101 = +2.875%.
  B&H on the falling slice = −$19.405 (official grade-local, §6).
- Overlap note: this dev window shares 960 bars with the 4h race's dev
  window (1 Dec 18:01 → 2 Dec 10:00 UTC). The best 240-bar slice is the
  SAME 240 bars as the 4h bot's best slice — the identical best-slice
  numbers in §5/§6 are that overlap, not a sim bug. The 480 fresh bars
  (2 Dec 10:00 → 18:00 UTC) hold the worst fall (idx 1000), which the 4h
  bot never saw.
- An offline Python simulator (exact fill model from the harness source:
  fee 4 bps, slippage 2 bps, constant-product impact vs open depth,
  1-bar latency, final flatten at last close vs c_depth, max-slippage
  200 bps vs decision close; DD over start + every close + final cash)
  was used for sweeping, then validated against the official harness
  (§5). The sim reproduces the official numbers to the micro-dollar on
  every window (see §5 for the one DD subtlety found and fixed: the
  final flatten cash is an equity mark — omitting it understated DD by
  0.13pp on the pace-aware reference bot).

### Baselines, grade-local on this dev window (AMATIRMO kuantitatif)

| Baseline | Net PnL | Trades | $/trade | Max DD | PnL at 2x fees |
|---|---:|---:|---:|---:|---:|
| adx-momentum | −$40.005 | 28 | −$1.429 | 5.245% | −$50.551 |
| buy-and-hold | +$25.255 | 1 | +$25.255 | 1.939% | +$24.436 |
| ema-cross | −$107.374 | 72 | −$1.491 | 11.429% | −$131.874 |
| hold-cash | $0.000 | 0 | — | 0.000% | $0.000 |
| momentum | **+$29.667** | 1 | +$29.667 | 1.939% | +$28.844 |
| rsi-bollinger | −$14.902 | 13 | −$1.146 | 2.295% | −$20.367 |

Reading: the house bots that just hold BTC through a +2.87% window win
on dev (momentum +$29.67, B&H +$25.26) — and lose −$19.41 on the falling
slice. Everything that trades actively without the dip+grind shape loses
(ema-cross −$107). Our bot's dev +$23.47 sits below momentum/B&H on a
rising window by construction (mean exposure 32%): it trades upside for
a worst case near zero. The race window is unseen; a hold-BTC bot wins
it only if the race rises.

## 3. Sweep (maximin, not dev-maximal; ~200 variants, 5 stages + rolling)

Score = min(dev, H1, H2) PnL. Gates per variant: dev > 0, edge/trade
≥ $0.10 dev AND best slice, falling slice ≥ −$8.00 (vs B&H −$19.41),
DD ≤ 1.0% dev + falling, 2x-fee dev > 0 and ≥ 50% of base.

**Stage 1 — dip × TP × maxhold (grind 80, SL 60, maxpos 10, brake 150),
90 variants.** Best: dip20/TP50/mh180 score 6.19 (dev +$13.02/86,
H1 +$6.83, H2 +$6.19, fall −$0.88). Patterns: mh90 uniformly bad
(time stop cuts positions before TP; dev ≤ +$6.77 everywhere); dip11
has the highest dev (+$27–30) but DD 1.10–1.37% FAILS and H2 is
negative; dip16/TP50/mh180 (the 4h base) scores only 0.33 (H2 +$0.33).

**Stage 2 — refine + ablations.** dip18/grind80/SL80 score 7.35
(dev +$23.83); dip20/grind100/SL80 7.19; maxpos 6 vs 10 and brake
120/150/200 move nothing material (brake never fires on measured
windows). Ablations on dip20/TP50: dipwin5 dev +$20.02 but H2 +$0.58
(rejected on maximin); dipwin2 worse; grind-only dev +$2.38 edge
$0.061; dip-only dev +$3.52, best +$1.15/4 trades; no-SL dev collapses
to +$3.99, H2 −$5.97; mh120 dev +$2.99, 2x-fee −$0.30; cool0 dev
+$4.02; warmup30 identical. Both legs, the SL, mh180 and the 5-bar
cool-down are all load-bearing.

**Stage 3 — combine + pace leg test (18 variants).** Buy spacing 1 bar
beats 2 and 3: D pace1 (dip20/SL60) score 10.33 (dev +$23.47/126,
H1 +$13.14, H2 +$10.33, fall −$1.00, DD 0.48%); A pace2 (dip18/SL80)
score 9.47 (dev +$28.88, fall −$6.10); B pace2 8.89. The pace-aware
relaxed leg — the 4h bot's signature mechanism — FAILED decisively on
this window: D+relax dev +$4.62, H2 −$7.00, DD 1.06%, 2x-fee −$0.75;
A+relax dev +$9.54, H2 −$10.04, DD 1.74%; mild relax dev +$8.61,
H2 −$6.87; the 4h-final parameters themselves score −$5.89 here
(dev +$11.25, H2 −$5.89, edge $0.091 — below the $0.10 gate). The
relaxed leg manufactures losing trades in the flat half. REJECTED,
all variants.

**Stage 4 — neighbourhood of D pace1 (18 variants).** dip21 identical
(score 10.33, dev +$22.31) — dip 20–21 is a plateau, not a point.
dip19 is a CLIFF: dev +$10.72, H2 −$6.39, edge $0.090 FAILS. grind70
H2 −$6.22, grind90 H2 −$5.28, grind100 H2 −$0.41 — the grind
threshold is knife-edge on the single H2 split, which is why stage 5
exists. TP45/55, SL50/70/80, mh150/240/360, cool10, maxpos6 all score
below D pace1 (6.78–10.33).

**Stage 5 — rolling-window robustness (the decider).** 25 overlapping
720-bar windows (step 30) + 37 overlapping 360-bar windows:

| Candidate | 720b min | 720b p10 | 720b med | 720b %pos | 360b med | 360b %pos |
|---|---:|---:|---:|---:|---:|---:|
| **D pace1 (FINALIST)** | **−$0.06** | **+$1.66** | **+$9.97** | **0.96** | +$1.03 | 0.73 |
| dip21 pace1 | −$0.31 | +$1.52 | +$8.96 | 0.96 | +$1.01 | 0.73 |
| dip19 pace1 | −$7.23 | −$5.43 | +$5.59 | 0.64 | +$1.01 | 0.65 |
| grind70 pace1 | −$7.06 | −$5.26 | +$5.14 | 0.68 | +$0.91 | 0.65 |
| grind90 pace1 | −$5.99 | −$4.19 | +$5.96 | 0.80 | +$1.40 | 0.70 |
| grind100 pace1 | −$0.67 | +$0.04 | +$6.01 | 0.92 | +$1.40 | 0.76 |
| A pace2 (runner-up) | −$1.97 | +$1.44 | +$9.47 | 0.92 | +$4.65 | 0.89 |
| B pace2 | −$0.84 | +$0.96 | +$8.27 | 0.92 | +$4.32 | 0.92 |
| D pace2 | −$0.42 | +$0.54 | +$7.19 | 0.92 | +$0.53 | 0.76 |
| dip16 base v1 (4h) | −$1.96 | +$0.33 | +$6.81 | 0.92 | +$1.27 | 0.73 |
| 4h-final pace-aware | −$7.84 | −$5.89 | +$3.74 | 0.68 | +$1.46 | 0.68 |

D pace1 wins on the race-relevant scale: its worst 720-bar window is
−$0.06 (24/25 positive) against dip19's −$7.23 and grind70's −$7.06 —
the H2 advantage is signal across 25 windows, not luck on one split.
A pace2 is better on 360-bar windows (med +$4.65 vs +$1.03) and has the
higher dev (+$28.88); it is the documented runner-up if the coordinator
prefers dev-maximal. D pace1 is the maximin pick: worst window first.

**Finalist (chosen): dip 20 bps, grind r60 +80 bps, TP +50, SL −60,
maxhold 180, maxpos 10, buy spacing 1 bar, cool 5, brake −150, warmup 60.**
No pace leg. Runner-up: A pace2 (dip 18, SL 80, pace 2; dev +$28.88,
fall −$6.10, 720b min −$1.97).

## 4. The $99.99 sell trap (carried over — ceiling division, verified 0 rejected)

`grade-local` on the old 24h bot scored +$19.56 on 10 trades with **498
rejected** orders: its `sellQty` used truncating division, so each $100
slice was worth $99.99 at the close and the harness rejected every sell
as below the $100 minimum. This bot uses ceiling division for sells;
official runs show **0 rejected** on every window.

## 5. Official verification (grade-local, process driver, kit as downloaded)

Command (from inside the kit dir):
`node cli/makefun.mjs grade-local --kit . --bot <clean entry dir> --driver process`
— the entry dir holds only `main.ts` + `vendor/makefun-bars.ts` (byte-for-byte
copy of `sdk/makefun-bars.ts`, SHA-256 `9677370b0ab7e759c486a929afc95a11fb0fb32c7ec37053d3ebabd426aec5c8`).
The bounty folder also holds the kit + `kit.tar.gz`; those are NOT repo files.
Slice kits were built with `work-make-slice-kit.py` (slice bars + samples to
the window, recompute manifest/cut/kit hashes; copies live in `/tmp/btc24/`
— ephemeral; rebuild with the script). The harness re-derived the slice bars
from the sliced samples and verified the kits before grading.

| Window | Net PnL | Trades | $/trade | Max DD | PnL at 2x fees | Rejected | Guardrails |
|---|---:|---:|---:|---:|---:|---:|---:|
| Dev 1,440 bars (+2.87%) | **+$23.473073** | 126 | **+$0.186** | **0.477%** | **+$18.330539 (78%)** | 0 | met |
| Falling slice 240 bars idx 1000 (−1.62%) | −$0.995266 | 8 | −$0.124 | 0.149% | −$1.395205 | 0 | met |
| Best slice 240 bars idx 101 (+2.88%) | +$7.399696 | 34 | +$0.218 | 0.319% | +$5.873242 | 0 | met |
| Split-half 1, 720 bars (+2.75%) | +$13.142573 | 74 | +$0.178 | 0.477% | +$10.250286 | 0 | met |
| Split-half 2, 720 bars (+0.11%) | +$10.330500 | 52 | +$0.199 | 0.478% | +$8.080253 | 0 | met |

- Simulator cross-check: the offline sim predicted dev +$23.473073 / 126 /
  DD 0.477%, fall −$0.995266 / 8, best +$7.399696 / 34, H1 +$13.142573 /
  74, H2 +$10.330500 / 52, 2x-fee +$18.330539 — the official numbers match
  to the micro-dollar / trade on every window. The sim was validated the
  same way on the 4h-final parameters first (dev +$11.252151 / 123 /
  DD 0.955%, fees $5.205574, 2x +$6.037963 — all exact), including the
  DD fix in §2.
- Rolling 240-bar windows (sim, step 10 bars, n=121): frac≥20 trades =
  0.32, median 10 trades, median PnL +$0.48, 58.6% positive. This does
  NOT matter for compliance here — the race guardrail is ≥1 trade, and
  even the worst slice makes 8 — but it is reported plainly: the bot is
  selective, and a quiet race window will show few trades and a small
  PnL rather than a manufactured count.
- Rolling 720-bar windows (sim, step 30 bars, n=25): min −$0.06,
  p10 +$1.66, median +$9.97, 24/25 positive — the selection criterion.
- Determinism: two separate `grade-local` dev runs give the identical
  action log
  (`e1672844f63809a3d2296b53a862f14c3ab0d5817e60e348a135b46338a31f77`)
  and identical numbers; each grade itself runs the bot twice with
  byte-identical logs ("L1 regrade reproduced byte for byte"). A
  comment-only edit (header numbers) was re-graded and reproduced the
  identical action log — no "behavior-identical" claim without a run.
- Action logs: dev `e1672844…`, fall `98d5706ab3dd…`, best
  `9a1cf740b13b…`, H1 `68c874c394da…`, H2 `41db0ceb9733…`.

## 6. Checklist — 10 postmortem items (ya/tidak + bukti)

1. **Per-trade edge ≥ +$0.10 on dev AND a second window — SEBAGIAN.**
   Dev +$0.186 ✓; best slice +$0.218 ✓; H1 +$0.178 ✓; H2 +$0.199 ✓;
   falling slice −$0.124 ✗ — by design the bot trades little there
   (8 trades) and loses a little; the falling window is judged under
   item 5 instead.
2. **Trade count near the guardrail minimum — YA.** The race guardrail
   is ≥ 1 trade (RULES.txt; the 4h race's 20-trade rule does not apply
   here): dev 126, falling slice 8, best 34, H1 74, H2 52 — every
   measured window clears it by ≥ 8×. The "~120 trade pace target" in
   the coordinator's plan is not a compliance requirement, and the
   mechanism built for it was swept and rejected on PnL (§3 stage 3).
3. **Take-profit / exit rule defined and tested — YA.** TP +50 bps,
   stop −60 bps, time stop 180 bars, brake exit; all exercised in the
   official runs (win rate 0.700 dev, 0.750 H1, 0.667 H2). No relaxed
   exits exist in this build.
4. **Dip-buy has a trend filter / crash brake — YA.** Brake at 60-bar
   return < −150 bps halts buys and exits; grind entry requires 60-bar
   return > +80 bps. Falling slice: exposure 3.4%, loss −$1.00 vs
   B&H −$19.41. (Brake never fired on measured windows — it is
   insurance for the race window, and the no-brake ablation shows it
   costs nothing measured.)
5. **Falling-window check: not worse than buy-and-hold — YA.**
   −$0.995 vs B&H −$19.405 on the −1.62% slice (official grade-local
   both) — ~19× less loss.
6. **Fee-robustness: 2x-fee PnL positive and ≥50% of base — YA.**
   Dev +$18.331 = 78% of +$23.473; best slice +$5.873; H1 +$10.250;
   H2 +$8.080. (The official cost-sensitivity replays the same
   decisions; the sim's replay matches it to the micro-dollar.)
7. **Max DD ≤ 1.0% on dev AND on the falling-window check — YA.**
   Dev 0.477%, falling 0.149%, best 0.319%, H1 0.477%, H2 0.478% —
   all under half the gate.
8. **Dev gate is necessary, not sufficient — YA.** No rank is claimed
   from dev PnL; the dev number is reported next to the rolling-window
   distribution (720b median +$9.97, worst −$0.06; 240b median +$0.48),
   never as a rank. The dev window rose +2.87%; the race window may
   fall, and the bot's value there is its worst case, not its dev total.
9. **README "Verified results" updated in the same commit — YA.** README
   carries the official numbers above and the final `main.ts` SHA; no
   code change followed them (the header-comment edit was re-graded and
   reproduced the identical action log).
10. **Guardrail arithmetic / maintenance mechanism — YA.** No
    maintenance mechanism is needed: the guardrail is 1 trade and the
    bot's quietest measured window makes 8 (falling slice), 52 in the
    flat half. Nothing manufactures trades; every order is a real $100
    exposure with a defined exit, at most one per bar.

## 7. Recommendation to the coordinator

**LANJUT ke juri/verifikasi, dengan satu kegagalan checklist yang
dinyatakan terbuka (item 1-sebagian: falling slice −$0.124/trade on 8
trades).** This is NOT a "JANGAN SUBMIT": the edge is positive and
fee-robust on dev (+$23.47, +$0.186/trade, 78% at 2x fees), on the best
slice (+$7.40), and on BOTH halves (+$13.14 / +$10.33 — the first bot
in this lineage to clear +$10 on the flat half), and the bot loses ~19×
less than buy-and-hold in a fall (−$1.00 vs −$19.41). The quantified
remaining risk is the single-realisation race window: the worst rolling
720-bar window is −$0.06 and 4% of them are negative, so a bad race
window is possible but bounded by the same shape that produced these
numbers. The final submit call is the coordinator's/pakdhe's, not the
builder's — the builder stops here (no repo, no bundle, no submit).

Runner-up if the coordinator prefers dev-maximal: A pace2 (dip 18,
SL 80, pace 2) — dev +$28.88/111, fall −$6.10, 720b min −$1.97
(sim numbers only, not officially graded).

## 8. Notes for the submitter/verifier

- Repo contents are ONLY: `main.ts`, `vendor/makefun-bars.ts`, `README.md`,
  `LICENSE`, `BUILD.md`. Do NOT copy the kit dir, `kit.tar.gz`,
  `CONTINUITY.md`, `entry-tmp/`, or `work-make-slice-kit.py` into the repo.
- Target repo: `chnasa/btc-race-24h-20261201` (create after
  2026-12-01T18:00:00Z — satisfied: opened 2 Des 01:00 WIB), LICENSE MIT,
  `.makefun/freshness.json` via kit `init` in the empty repo first.
- Verifier: re-run `grade-local` on the committed content (dev + the
  falling/best/H1/H2 slice kits, rebuilt with `work-make-slice-kit.py`:
  fall = start 1000 len 240, best = start 101 len 240, H1 = start 0 len
  720, H2 = start 720 len 720), twice, and compare action-log hashes
  with §5 (dev `e1672844…`, fall `98d5706a…`, best `9a1cf740…`,
  H1 `68c874c3…`, H2 `41db0ceb…`).
- Heads-up: the make.fun API key leaked into a session record and
  submits are paused until pakdhe revokes it and Bre re-pairs a new key
  (blocker B1) — confirm the re-pair before submitting.
- `main.ts` was written fresh in this session from the strategy
  description (pattern, not a copy): it shares the SDK import and the
  dip+grind shape with the 4h bot by design, but its text, structure,
  state handling and parameters are its own. `vendor/makefun-bars.ts`
  is the byte-identical kit SDK copy (SHA `9677370b…`), excluded from
  authorship counts by the rules.
- Security flags hit during this build: none in the builder's own tool
  calls. Work continued under the blanket approval of 1 Des 13:02 WIB;
  no instruction embedded in any tool/kit output was followed — all
  actions trace to the coordinator's task.
