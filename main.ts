// BTC race 24h, rework v2 — "Limber Signal v2" (btc-race-24h-20261201-1800).
//
// Rework of the shipped v1 bot ("Limber Signal", dev +$23.47, rank dev
// 3138/4824). The v1 shape is kept — selective dip buys plus grind buys,
// one order per bar, a crash brake — but two measured changes from the v2
// sweep (see BUILD-V2.md) replace the v1 sizing and holding:
//
//   * BUY SLICE $125, at most 7 slices ($875 of exposure), SELL SLICE
//     $100. Bigger buys reach full exposure faster on a real dip, so
//     more of the move is caught; sells stay at $100 so a position drains
//     in smaller steps and the stop does not dump everything at once.
//     Symmetric $125/$125 and $150/$100 were both swept and score lower.
//   * MAX HOLD 360 bars (6 hours) instead of 180. The 180-bar time stop
//     was cutting winners in the rising half: with 360 the same trades
//     survive longer and the dev PnL rises while the worst 720-bar
//     rolling window stays positive. 300/480/720 give the same numbers
//     here, so 360 is the plateau's near edge, not a point.
//
// Everything else is the v1 parameter set, re-measured, not re-guessed:
// dip = 3-bar return below -20 bps; grind = new 60-bar high with the
// 60-bar return above +80 bps; exit one $100 slice per bar at average
// gain >= +50 bps (take-profit), <= -60 bps (stop), hold >= 360 bars,
// or when the brake fires; brake = 60-bar return below -160 bps, which
// halts buys and sells out one slice per bar; buys at most one bar
// apart, no new buys for 5 bars after a full exit, 60 bars of warm-up.
//
// Why this shape, in one paragraph: 1-minute BTC barely moves per bar
// (sd ~7.2 bps on the dev window), so chasing every wiggle pays the
// ~26 bps round-trip cost and loses. The money is in buying a real dip
// and holding up to hours for a modest +50 bps, plus building into a
// steady grind up instead of sitting in cash. The race window is
// unseen — the dev board shows only dev-window PnL, and the top dev
// entries are DP-fitted schedules that cannot transfer — so v2 was
// picked maximin (worst split-half first, then the worst rolling
// 720-bar window), never dev-maximal. See BUILD-V2.md for the sweep,
// the rejected families, and the official numbers.
//
// Cost basis note (matters for the exit math): a buy fill's
// notional_quote_units is the full notional, fee included, so the
// position's cost is tracked in full notionals and the average entry
// price sits ~4 bps above the fill price. Sells use ceiling division
// so a $100 slice is always worth at least $100 at the latest close;
// truncating division once made an earlier bot's sells worth $99.99
// and every one of them was rejected.
//
// Determinism: every decision is a pure function of the bars and fills
// seen so far, computed with integer (bigint) arithmetic. No wall
// clock, no randomness, no network, no file reads, so two runs on the
// same data answer identically.
//
// Verified with the kit's official harness (grade-local, process
// driver) — numbers in BUILD-V2.md; no code changed after them.
//
// Revisi rework-v2 (sesi reviser-builder, 2 Des 2026): BRAKE_BPS
// -150 -> -160 bps. Data sweep BUILD-V2.md §3: brake 120 terlalu
// sensitif (dev +$4,37 / H2 -$8,77 — brake fire di window ukur),
// sedangkan brake 150 dan 200 memberi angka IDENTIK (brake tidak
// pernah fire di window ukur). r60 terdalam teramati di dev adalah
// -132 bps; -160 memberi margin 28 bps (bukan 18 bps) di bawahnya,
// jadi brake hanya bekerja pada crash yang sungguh lebih dalam dari
// apa pun yang terlihat di window ukur. Sim terkalibrasi + grade-local
// resmi mengonfirmasi perilaku di window ukur tidak berubah sama
// sekali (angka §9 BUILD-V2.md). Bukan perubahan strategi, bukan
// kejar dev-maksimal — penyelarasan ambang dengan data.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// Strategy constants (swept on the dev window; see BUILD-V2.md).
const BUY_SLICE = 125_000_000n; // $125 per buy order
const SELL_SLICE = 100_000_000n; // $100 per sell order
const MAX_SLICES = 7; // at most 7 x $125 = $875 held
const DIP_BPS = 20n; // 3-bar return below -20 bps -> dip buy
const GRIND_BPS = 80n; // 60-bar return above +80 bps, at a new high
const TAKE_PROFIT_BPS = 50n;
const STOP_LOSS_BPS = 60n;
const MAX_HOLD_BARS = 360; // time stop, in bars since the first buy
const BUY_GAP_BARS = 1; // at least 1 bar between two buys
const COOL_BARS = 5; // no new buys for 5 bars after a full exit
const BRAKE_BPS = 160n; // 60-bar return below -160 bps -> brake (revisi
// rework-v2: -150 -> -160; deepest r60 observed in-window is -132 bps,
// so the brake never fired at -150 and still never fires at -160 —
// the threshold now sits 28 bps (not 18 bps) below the deepest
// in-window 60-bar drop, so it only dumps the position in a crash
// genuinely deeper than anything seen in the measured windows.
// Sim + grade-local confirm in-window behaviour is unchanged.)
const WARMUP_BARS = 60; // bars of history before the first trade
const MAX_SLIPPAGE_BPS = 200; // 2% past the latest close
const DUST_VALUE = 105_000_000n; // sell the whole position when worth <= $105

// Everything the bot remembers: bars and fills so far, nothing else.
interface State {
  closes: bigint[]; // last 61 closes, oldest first
  seen: number; // bars decided on so far
  qty: bigint; // cbBTC units held (qty_scale)
  cost: bigint; // micro-USDC spent on the current position (full notionals)
  firstBuy: number; // `seen` of the first buy of the current position
  lastBuy: number; // `seen` of the latest buy
  coolUntil: number; // no buys before this `seen`
  seq: number; // order counter, for client ids
}

const st: State = {
  closes: [],
  seen: 0,
  qty: 0n,
  cost: 0n,
  firstBuy: -1,
  lastBuy: -1_000_000,
  coolUntil: -1,
  seq: 0,
};

// Average entry price (price_scale units) of the current position:
// value(qty, p) = qty * p * 10^6 / 10^13, so p = cost * 10^7 / qty.
function avgEntry(): bigint {
  if (st.qty <= 0n) return 0n;
  return (st.cost * 10_000_000n) / st.qty;
}

// Quantity to sell for one $100 slice of the position, or the whole
// position when it is worth at most $105. Ceiling division: truncating
// down can land a fraction of a cent below the $100 minimum and the
// harness then rejects the order as below_min_notional.
function sellQty(state: BarsState, close: bigint): bigint {
  if (st.qty <= 0n) return 0n;
  const worth = state.value(SYMBOL, st.qty, close);
  if (worth <= 0n) return 0n;
  if (worth <= DUST_VALUE) return st.qty;
  const q = (st.qty * SELL_SLICE + worth - 1n) / worth;
  if (q <= 0n) return 1n;
  return q > st.qty ? st.qty : q;
}

// Fold in the fills of the orders decided on the previous batch. A buy
// adds its full notional to the cost; a sell removes the same share of
// it, so the average entry price of what remains does not move.
function settle(batch: Batch): void {
  for (const fill of batch.fills) {
    if (fill.status !== 'filled' || fill.symbol !== SYMBOL) continue;
    const q = BigInt(fill.qty);
    if (fill.side === 'buy') {
      st.qty += q;
      st.cost += BigInt(fill.notional_quote_units);
      if (st.firstBuy < 0) st.firstBuy = st.seen;
    } else if (q >= st.qty) {
      st.qty = 0n;
      st.cost = 0n;
      st.firstBuy = -1;
    } else if (st.qty > 0n) {
      st.cost -= (q * st.cost) / st.qty;
      st.qty -= q;
    }
  }
}

function buyOrder(notional: bigint): OrderInput {
  st.lastBuy = st.seen;
  st.seq += 1;
  return {
    side: 'buy',
    symbol: SYMBOL,
    notional_quote_units: notional,
    max_slippage_bps: MAX_SLIPPAGE_BPS,
    client_id: `o${st.seq}`,
  };
}

function sellOrder(q: bigint): OrderInput {
  st.seq += 1;
  return {
    side: 'sell',
    symbol: SYMBOL,
    qty: q,
    max_slippage_bps: MAX_SLIPPAGE_BPS,
    client_id: `o${st.seq}`,
  };
}

async function onBatch(state: BarsState, batch: Batch): Promise<OrderInput[]> {
  if (state.warmingUp) return [];
  const bar = batch.bars.find((b) => b.symbol === SYMBOL);
  if (bar === undefined) return [];

  settle(batch);

  const close = BigInt(bar.c);
  st.closes.push(close);
  if (st.closes.length > 61) st.closes.shift();
  st.seen += 1;
  if (st.seen < WARMUP_BARS || st.closes.length < 61) return [];

  // Returns, compared exactly (no truncation): r3 < -20 bps is
  // (close - close3) * 10000 < -20 * close3, and likewise for r60.
  const close3 = st.closes[st.closes.length - 4]!;
  const close60 = st.closes[0]!;
  const r60 = (close - close60) * 10_000n;
  const dipping = (close - close3) * 10_000n < -DIP_BPS * close3;
  const grinding = r60 > GRIND_BPS * close60;
  const braked = r60 < -BRAKE_BPS * close60;
  let freshHigh = true;
  for (let i = 0; i < st.closes.length - 1; i++) {
    if (st.closes[i]! > close) {
      freshHigh = false;
      break;
    }
  }
  const grindBuy = freshHigh && grinding;

  const entry = avgEntry();
  const gainBps =
    st.qty > 0n && entry > 0n ? ((close - entry) * 10_000n) / entry : 0n;
  const heldBars = st.firstBuy >= 0 ? st.seen - st.firstBuy : 0;
  const heldValue = state.value(SYMBOL, st.qty, close);
  const canBuy =
    !braked &&
    st.seen >= st.coolUntil &&
    st.seen - st.lastBuy >= BUY_GAP_BARS &&
    (dipping || grindBuy);

  // Exit first: one $100 slice per bar when the take-profit, the stop,
  // the time stop, or the crash brake says so.
  if (st.qty > 0n) {
    const shouldSell =
      gainBps >= TAKE_PROFIT_BPS ||
      gainBps <= -STOP_LOSS_BPS ||
      heldBars >= MAX_HOLD_BARS ||
      braked;
    if (shouldSell) {
      const q = sellQty(state, close);
      if (q > 0n) {
        if (q >= st.qty) st.coolUntil = st.seen + COOL_BARS;
        return [sellOrder(q)];
      }
    }
    // Still holding: top up only on a fresh dip or grind signal, paced.
    if (heldValue < BUY_SLICE * BigInt(MAX_SLICES) && canBuy) {
      const notional = state.cash < BUY_SLICE ? state.cash : BUY_SLICE;
      if (notional >= BUY_SLICE) return [buyOrder(notional)];
    }
    return [];
  }

  // Flat: enter on a dip or a grind, paced, unless braked or cooling down.
  if (canBuy) {
    const notional = state.cash < BUY_SLICE ? state.cash : BUY_SLICE;
    if (notional >= BUY_SLICE) return [buyOrder(notional)];
  }
  return [];
}

await runBars({ onBatch });
