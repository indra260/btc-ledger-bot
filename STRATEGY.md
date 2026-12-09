# STRATEGY.md — BTC Ledger bot ("12-hour trend rider")

## The idea in one paragraph

This bot only trades when an altcoin is in a confirmed multi-hour uptrend
against BTC, and otherwise sits in BTC. Per asset (ETH, SOL, RAY,
independently) it buys 33% of total holdings when the close is more than
2.5% above the close 48 candles (12 hours) earlier, and sells the whole
position when the close falls below the higher of a 5% trailing stop under
the highest close since entry and a 3% hard stop under the entry close. It
never trades on the last step, never uses leverage, and holds at most one
position per asset. Every threshold is an exact integer comparison on BigInt
prices; there is no randomness, no clock, no network, and no float anywhere,
so the bot is a pure function of the candle lines and its two runs agree
byte for byte.

## Why this shape

The practice window (1–4 Dec 2026, 288 steps) taught three things:

1. **15-minute noise is mean-reverting, not trending.** Lag-1
   autocorrelation of 15-minute log returns is −0.13 (ETH) and −0.16 (SOL);
   the shipped one-candle momentum baseline scores **0.62** on the practice
   window (final 0.788 BTC, 21.2% drawdown, 440 trades). Chasing single
   candles pays the 0.3% fee both ways and loses.
2. **The money is in the multi-day drift.** Alts ended the window +7% to
   +10% vs BTC (ETH +9.5%, SOL +7.1%, RAY +9.9%), and essentially all of it
   arrived in the second half (steps 144–287: +8% to +9.4%; first half:
   −0.9% to +0.4%). A 12-hour confirmation filter is long enough to skip
   the chop and short enough to catch a 3-day trend.
3. **Drawdown is scored, not just felt.** Score = final BTC × (1 − worst
   drawdown), so a 5% give-back costs 5% of score even if the trade ends in
   profit. The exit is therefore two stops at once: the trailing stop lets a
   winner run, the hard stop caps a loser at ~3% below entry.

## The rules, exactly

- **Entry (flat only):** `close > close_48_ago × 1.025`, i.e.
  `close × 1000 > close_48_ago × 1025` in integers. Buy 33% of total
  holdings (`E` = BTC balance + positions at latest closes). The buy is
  issued only when the bot's mirrored BTC balance, less the spends of buys
  still waiting to fill, covers it, so it never sends an order the replay
  must reject for insufficient funds.
- **Exit (holding only):** sell 100% when
  `close < peak × 0.95` **or** `close < entry × 0.97`, where `peak` is the
  highest close seen since entry and `entry` the close of the entry candle.
  Both comparisons are integer cross-multiplications
  (`close × 100 < peak × 95`, `close × 100 < entry × 97`).
- **No scale-in.** A second buy would need at least 20% of holdings (the
  protocol minimum), and three assets scaling at once cannot all be funded
  from the 1 BTC start — in backtests the later top-ups mostly failed their
  balance check, so one clean 33% entry per asset is worth more than a
  contested top-up.
- **Last step:** hold on step 287 (the 288th step). An order decided there
  can never fill.
- **Re-entry:** after an exit the asset is flat again, so a still-positive
  48-candle return re-enters on the next candle. In the practice window this
  never fired (3 trades total), but it is the correct behaviour if a trend
  resumes after a stop-out.

## Bookkeeping (how the bot knows what it holds)

The replay never tells the bot its balance, so the bot mirrors the ledger
itself, per asset, with the same integer arithmetic the replay uses
(0.3% fee, floors). A pending order settles when that asset's next line
arrives exactly one step (15 minutes) later, at that candle's open. A line
arriving later means the order was rejected (no candle at the next step) and
the position is unchanged. A buy whose quantity floors to 0 takes no BTC.
Total holdings `E` is the mirrored BTC balance plus positions at latest
closes; buys are sized off it.

## Measured results (kit's own grader, practice window, `--driver process`)

| Entry | Score | Final BTC | Worst DD | Trades | Rejected |
|---|---|---|---|---|---|
| This bot | **1.0483 BTC** | 1.0693 BTC | 1.96% | 3 | 0 |
| Hold baseline | 1.0000 BTC | 1.0000 BTC | 0% | 0 (ineligible) | 0 |
| Momentum baseline | 0.6209 BTC | 0.7880 BTC | 21.20% | 440 | 0 |

The bot's three trades: RAY buy 33% at step 74, ETH buy 33% at step 231,
SOL buy 33% at step 240; no exits fired (no stop was hit); positions were
closed by the end-of-window sale. Determinism: two separate
`grade-local` runs produced the identical action-log hash
(`f1881be7…`), and each grading runs the bot twice and compares the logs.

## Honest limits

- **One window, one regime.** Everything above is fitted to a single
  3-day practice window in which alts rose vs BTC. On a mirrored
  (sign-flipped) copy of the same window — alts falling ~8% vs BTC — this
  bot scores **0.9564** (final 0.9829 BTC, 2.70% drawdown, 4 trades):
  it still loses, because a confirmed +2.5% 12-hour bounce in a downtrend
  is usually a dead-cat bounce that then hits the hard stop. The 2.5%
  entry bar and the 3% hard stop are what keep that loss small; a plain
  buy-and-hold of the same window scores 0.919.
- **Flat windows cost a little.** On the flat first half of the practice
  window alone the bot scores 0.9895 (a few false entries, each stopped
  out near cost). Staying flat would score 1.0000 but takes no prize; the
  bot trades only when the 12-hour trend confirms, so the cost of waiting
  is bounded to a few small stopped-out entries.
- **No prediction of the final window.** The final candles (11–14 Dec)
  do not exist yet. This strategy bets that a 12-hour trend vs BTC, once
  established, tends to persist for the rest of a 3-day window — true in
  the practice window, unproven in general. If the final window chops
  sideways, the bot will sit mostly in BTC and score near 1.0.

## Parameters (all in `main.ts`, all exact integers)

| Parameter | Value |
|---|---|
| Lookback | 48 candles (12 hours) |
| Entry threshold | +2.5% over lookback |
| Buy size | 33% of total holdings |
| Trailing stop | 5% under peak close since entry |
| Hard stop | 3% under entry close |
| Sell size | 100% of the position |
| Assets | ETH, SOL, RAY (quoted in BTC) |
