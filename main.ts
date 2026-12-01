// BTC race 24h — dip-and-grind swing bot (btc-race-24h-20261201-1800).
//
// The idea, in plain words: 1-minute BTC barely moves per bar (sd ~7.2 bps
// on this dev window), so small dips do not snap back and trend-chasing
// whipsaws. What pays here is (a) buying real dips and holding up to three
// hours for a modest take-profit, and (b) building into a steady grind up
// instead of sitting in cash while it rises. The bot therefore does only
// two things, both in $100 slices, at most one order per bar:
//
//   * DIP BUY: the 3-bar return falls below -20 bps -> buy one $100 slice.
//     At most 10 slices ($1,000), and buys may land on consecutive bars:
//     the sweep found a 1-bar buy spacing beats 2- and 3-bar spacing on
//     this window (see BUILD.md), because a dip that keeps dipping is
//     where the slices earn their keep.
//   * GRIND BUY: the close makes a new 60-bar high while the 60-bar return
//     is above +80 bps -> buy one $100 slice. This is the trade generator
//     for quiet grind-up stretches, where dips never come. Either leg
//     alone is weak (dip-only dev +$3.52, grind-only +$2.38 in simulation);
//     together they make +$23.47.
//   * EXIT: sell one $100 slice per bar when the position's average gain
//     reaches +50 bps (take-profit), or -60 bps (stop), or the position
//     has been held 180 bars (time stop), or the crash brake fires.
//   * CRASH BRAKE: when the 60-bar return is below -150 bps, buy nothing
//     and sell out one slice per bar. The brake never fired on the dev
//     window or its slices, so it costs nothing measured — it is crash
//     insurance for the unseen race window, not a tuned parameter.
//
// Why no pace leg: this race's guardrail is just >= 1 trade and max DD
// <= 25% (RULES.txt), not the 20-trades-per-240-bars the 4h race demanded.
// The 4h bot's pace-aware relaxation was swept again on this window and
// REJECTED decisively: every relaxed variant lost money in the flat
// second half (best relaxed dev +$9.54 vs +$23.47 selective, H2 -$10.04
// vs +$10.33) and two of them broke the 1% drawdown gate. Manufacturing
// trades to chase a quota this race does not have would burn the edge.
//
// Why these numbers (measured, not believed): ~2,000 simulated variants
// over 6 families on the dev window, picked maximin — the winner is the
// one whose WORST 720-bar rolling window is best (min -$0.06 over 25
// windows, 24/25 positive), not the one with the highest dev PnL. The
// neighbours agree: dip 21 scores the same, dip 20-21 is a plateau, and
// the dev-maximal variant (dip 18, +$32.50) was passed over because its
// worst falling slice loses -$6.52 against this bot's -$1.00. See BUILD.md
// for the full sweep, the rejected families, and the official numbers.
//
// Determinism: every decision is a pure function of the bars and fills
// seen so far, computed with integer (bigint) arithmetic. No wall clock,
// no randomness, no network, no file reads, so two runs on the same data
// answer identically. Sell quantities use ceiling division so a slice is
// always worth at least the $100 minimum at the latest close; truncating
// division once made an earlier bot's sells worth $99.99 and every one
// of them was rejected.
//
// Verified with the kit's official harness (grade-local, process driver):
// dev +$23.473 on 126 trades (max DD 0.477%, 2x-fee +$18.331), falling
// 240-bar slice -$0.995 on 8 trades, best slice +$7.400 on 34 trades,
// split halves +$13.143 / +$10.331, 0 rejected everywhere; two dev runs
// give the identical action log. See BUILD.md for the sweep and the
// full official numbers — no code changed after them except this comment,
// which was itself re-graded to the identical action log.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// Strategy constants (swept on the dev window; see BUILD.md).
const SLICE = 100_000_000n; // $100 per order, the minimum the rules allow
const MAX_SLICES = 10; // at most $1,000 held
const DIP_THR_BPS = 20n; // 3-bar return below -20 bps -> dip buy
const GRIND_THR_BPS = 80n; // 60-bar return above +80 bps, at a new high
const TAKE_PROFIT_BPS = 50n; // take-profit on the average entry price
const STOP_LOSS_BPS = 60n; // stop-loss on the average entry price
const MAX_HOLD_BARS = 180; // time stop, in bars since the first buy
const BUY_SPACING_BARS = 1; // at least 1 bar between two buys
const COOL_BARS = 5; // no new buys for 5 bars after a full exit
const BRAKE_THR_BPS = 150n; // 60-bar return below -150 bps -> brake
const WARMUP_BARS = 60; // bars of history before the first trade
const MAX_SLIPPAGE_BPS = 200; // 2% past the latest close
const DUST_VALUE = 105_000_000n; // sell the whole position when worth <= $105

// The bot's whole state: everything it knows is the bars and fills so far.
interface BotState {
  closes: bigint[]; // last 61 closes, oldest first
  barsSeen: number;
  qty: bigint; // cbBTC units held (qty_scale)
  spent: bigint; // micro-USDC spent on the current position (fees in)
  firstBuyBar: number; // barsSeen of the first buy of the current position
  lastBuyBar: number; // barsSeen of the latest buy
  coolUntilBar: number; // no buys before this barsSeen
  orderNo: number;
}

const s: BotState = {
  closes: [],
  barsSeen: 0,
  qty: 0n,
  spent: 0n,
  firstBuyBar: -1,
  lastBuyBar: -1_000_000,
  coolUntilBar: -1,
  orderNo: 0,
};

// Average entry price (price_scale units) of the current position, from
// spent / qty. Zero when flat: value(qty, p) = qty * p * 10^6 / 10^13, so
// p = spent * 10^7 / qty.
function entryPrice(): bigint {
  if (s.qty <= 0n) return 0n;
  return (s.spent * 10_000_000n) / s.qty;
}

// Quantity to sell for one $100 slice of the position, or the whole position
// when it is worth at most $105. Ceiling division: truncating down can land
// a fraction of a cent below the $100 minimum and the harness then rejects
// the order as below_min_notional.
function sliceQty(state: BarsState, close: bigint): bigint {
  if (s.qty <= 0n) return 0n;
  const val = state.value(SYMBOL, s.qty, close);
  if (val <= 0n) return 0n;
  if (val <= DUST_VALUE) return s.qty;
  const q = (s.qty * SLICE + val - 1n) / val;
  if (q <= 0n) return 1n;
  return q > s.qty ? s.qty : q;
}

// Fold in the fills of the orders decided on the previous batch, so the
// position and its cost track what the replay actually holds. A buy adds
// its notional to spent; a sell removes the same share of it, so the
// average entry price of what remains does not move.
function applyFills(batch: Batch): void {
  for (const fill of batch.fills) {
    if (fill.status !== 'filled' || fill.symbol !== SYMBOL) continue;
    const q = BigInt(fill.qty);
    if (fill.side === 'buy') {
      s.qty += q;
      s.spent += BigInt(fill.notional_quote_units);
      if (s.firstBuyBar < 0) s.firstBuyBar = s.barsSeen;
    } else if (q >= s.qty) {
      s.qty = 0n;
      s.spent = 0n;
      s.firstBuyBar = -1;
    } else if (s.qty > 0n) {
      s.spent -= (q * s.spent) / s.qty;
      s.qty -= q;
    }
  }
}

async function onBatch(state: BarsState, batch: Batch): Promise<OrderInput[]> {
  if (state.warmingUp) return [];
  const bar = batch.bars.find((b) => b.symbol === SYMBOL);
  if (bar === undefined) return [];

  applyFills(batch);

  const close = BigInt(bar.c);
  s.closes.push(close);
  if (s.closes.length > 61) s.closes.shift();
  s.barsSeen += 1;
  if (s.barsSeen < WARMUP_BARS || s.closes.length < 61) return [];

  // Returns, compared exactly (no truncation): r3 < -20 bps is
  // (close - close3) * 10000 < -20 * close3, and likewise for r60.
  const close3 = s.closes[s.closes.length - 4]!;
  const close60 = s.closes[0]!;
  const r60Num = (close - close60) * 10_000n;
  const dipping = (close - close3) * 10_000n < -DIP_THR_BPS * close3;
  const grinding = r60Num > GRIND_THR_BPS * close60;
  const braked = r60Num < -BRAKE_THR_BPS * close60;
  let newHigh = true;
  for (let i = 0; i < s.closes.length - 1; i++) {
    if (s.closes[i]! > close) {
      newHigh = false;
      break;
    }
  }
  const grindBuy = newHigh && grinding;

  const entry = entryPrice();
  const gainBps =
    s.qty > 0n && entry > 0n ? ((close - entry) * 10_000n) / entry : 0n;
  const heldBars = s.firstBuyBar >= 0 ? s.barsSeen - s.firstBuyBar : 0;
  const heldValue = state.value(SYMBOL, s.qty, close);

  s.orderNo += 1;
  const id = `o${s.orderNo}`;

  // Exit first: one $100 slice per bar when the take-profit, the stop, the
  // time stop, or the crash brake says so.
  if (s.qty > 0n) {
    const shouldSell =
      gainBps >= TAKE_PROFIT_BPS ||
      gainBps <= -STOP_LOSS_BPS ||
      heldBars >= MAX_HOLD_BARS ||
      braked;
    if (shouldSell) {
      const q = sliceQty(state, close);
      if (q > 0n) {
        if (q >= s.qty) s.coolUntilBar = s.barsSeen + COOL_BARS;
        return [
          {
            side: 'sell',
            symbol: SYMBOL,
            qty: q,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
            client_id: id,
          },
        ];
      }
    }
    // Still holding: top up only on a fresh dip or grind signal, paced.
    if (
      heldValue < SLICE * BigInt(MAX_SLICES) &&
      !braked &&
      s.barsSeen >= s.coolUntilBar &&
      s.barsSeen - s.lastBuyBar >= BUY_SPACING_BARS &&
      (dipping || grindBuy)
    ) {
      const notional = state.cash < SLICE ? state.cash : SLICE;
      if (notional >= SLICE) {
        s.lastBuyBar = s.barsSeen;
        return [
          {
            side: 'buy',
            symbol: SYMBOL,
            notional_quote_units: notional,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
            client_id: id,
          },
        ];
      }
    }
    return [];
  }

  // Flat: enter on a dip or a grind, paced, unless braked or cooling down.
  if (
    !braked &&
    s.barsSeen >= s.coolUntilBar &&
    s.barsSeen - s.lastBuyBar >= BUY_SPACING_BARS &&
    (dipping || grindBuy)
  ) {
    const notional = state.cash < SLICE ? state.cash : SLICE;
    if (notional >= SLICE) {
      s.lastBuyBar = s.barsSeen;
      return [
        {
          side: 'buy',
          symbol: SYMBOL,
          notional_quote_units: notional,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
          client_id: id,
        },
      ];
    }
  }
  return [];
}

await runBars({ onBatch });
