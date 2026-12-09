# BTC Ledger Bot — 12-Hour Trend Rider

[![make.fun competition](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/indra260/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/indra260/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for the [make.fun competition](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
"BTC Ledger: Trade 14 Assets, Keep the Most BTC" ($50 prize pool, 3 places).
A trading bot that starts with 1 paper BTC and trades ETH, SOL and RAY
against BTC on 15-minute candles, scored on final BTC × (1 − worst
drawdown).

## Strategy

Per asset, independently: buy 33% of total holdings when the close is more
than 2.5% above the close 48 candles (12 hours) earlier; sell the whole
position when the close falls below the higher of a 5% trailing stop under
the highest close since entry and a 3% hard stop under the entry close.
Otherwise it sits in BTC. See [STRATEGY.md](STRATEGY.md) for the full
reasoning, the practice-window evidence, and the honest limits.

## Practice-window result (kit's own grader)

| | Score | Final BTC | Worst drawdown | Trades |
|---|---|---|---|---|
| This bot | **1.0483 BTC** | 1.0693 BTC | 1.96% | 3 |
| Hold baseline | 1.0000 BTC | 1.0000 BTC | 0% | 0 (ineligible) |
| Momentum baseline | 0.6209 BTC | 0.7880 BTC | 21.20% | 440 |

Determinism verified: two separate `grade-local` runs produced the
identical action-log hash. No randomness, no clock, no network — the bot is
a pure function of the candle lines, computed entirely in exact BigInt
arithmetic.

## How it runs

`main.ts` (Node 22+, no dependencies, no imports) reads one candle line per
line on stdin and writes exactly one decision line per line on stdout, in
lockstep, until EOF. Grade it locally with the kit, the way the server does:

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process --worktree
```

```json
{"asset":"ETH","t":1796084100000,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
```

answered with one of:

```json
{"action":"hold"}
{"action":"buy","pct":33}
{"action":"sell","pct":100}
```

## Layout

- `main.ts` — the bot (entrypoint).
- `STRATEGY.md` — how the bot decides.
- `LICENSE` — MIT.
