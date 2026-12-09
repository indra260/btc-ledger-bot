// BTC Ledger bot: 12-hour trend rider with a two-part exit.
//
// Strategy (see STRATEGY.md for the full reasoning): per asset, independently,
//   - ENTER when flat and the close is more than 2.5% above the close 48
//     candles (12 hours) earlier: buy 33% of total holdings.
//   - EXIT the whole position when the close falls below the higher of
//     (a) 5% under the highest close since entry (trailing stop: let a trend
//     run, cut it when it turns) and (b) 3% under the entry close (hard stop:
//     never give back more than ~3% on a trade that never got going).
//   - HOLD on the last step (step 287): an order decided there can never fill.
//   - No scale-in: a second buy would need at least 20% of holdings (the
//     protocol minimum), and three assets scaling at once cannot all be funded
//     from the 1 BTC start, so the second buy mostly fails its balance check;
//     one clean 33% entry per asset is worth more than a contested top-up.
//
// Why this shape: on the practice window the 15-minute candles are
// mean-reverting noise (one-candle momentum loses ~38% of score; the shipped
// momentum baseline scores 0.62), while the multi-day drift is where the money
// is (alts ended +7% to +10% vs BTC). A 12-hour confirmation filter keeps the
// bot in BTC through chop and only pays the 0.3% fee when a real trend is
// running; the two-part exit caps the worst drawdown, which the score
// multiplies straight into the final BTC.
//
// Exactness: every price and amount is a BigInt (pBTC, 10^-12 BTC); all
// thresholds are integer cross-multiplications, never floats. No randomness,
// no clock, no network, no environment reads: the answers are a pure function
// of the candle lines, so two runs agree byte for byte.
//
// Bookkeeping: the bot mirrors the replay's ledger for itself, per asset, so
// it knows its BTC balance, its quantities and its pending orders. A pending
// order settles when that asset's next line arrives exactly one step later,
// at that candle's open, with the same integer arithmetic the replay uses
// (0.3% fee, floors). A line arriving later means the order was rejected
// (no candle next step) and the position is unchanged. A buy is only issued
// when the mirrored balance, less the spends of buys still waiting to fill,
// covers it, so the bot never sends an order the replay must reject.
//
// The protocol (agent-fun/btc-ledger/v1): one JSON object per line in, one
// decision line out, in lockstep, stdin until EOF then exit:
//   in:  {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//   out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
// Prices are decimal integer strings in pBTC per whole unit; volume is "0".

const STEP_MS = 15 * 60_000;
const LAST_STEP = 287; // 288 steps, 0..287; an order on the last step never fills.
const LOOKBACK = 48; // candles: 48 x 15 minutes = 12 hours.
const ENTER_NUM = 1025n; // enter when close x 1000 > close 48 ago x 1025 (+2.5%).
const TRAIL_NUM = 95n; // trailing stop: exit under 95% of the peak close.
const HARD_NUM = 97n; // hard stop: exit under 97% of the entry close.
const BUY_PCT = 33;
const SELL_PCT = 100;
const PBTC = 1_000_000_000_000n; // pBTC per BTC; also 10^-12 units per unit.
const FEE_NUM = 9970n; // after a 0.3% fee: x * 9970 / 10000.
const FEE_DEN = 10_000n;
const HOLD = '{"action":"hold"}\n';
const ASSETS = ['ETH', 'SOL', 'RAY'] as const;

/** What the bot holds of one asset: its closes, its open position, its pending order. */
interface AssetState {
  closes: bigint[];
  entry: bigint; // close of the candle the entry was decided on (0 when flat).
  peak: bigint; // highest close seen since entry (0 when flat).
  held: boolean; // a filled position is open (set only when a buy fill is seen).
  qty: bigint; // units held, in 10^-12 units.
  pending: { side: 'buy' | 'sell'; amount: bigint; t: number } | null;
}

const states = new Map<string, AssetState>();
for (const a of ASSETS) {
  states.set(a, { closes: [], entry: 0n, peak: 0n, held: false, qty: 0n, pending: null });
}

let btc = PBTC; // the mirrored BTC balance, in pBTC.
const latest = new Map<string, bigint>(); // latest close per asset, in pBTC.
let t0: number | null = null; // close time of the first line seen.

/** Total holdings E: the mirrored BTC balance plus every position at its latest close. */
function equity(): bigint {
  let e = btc;
  for (const a of ASSETS) {
    const st = states.get(a)!;
    const c = latest.get(a);
    if (st.qty > 0n && c !== undefined) e += (st.qty * c) / PBTC;
  }
  return e;
}

/** Spends of buys still waiting to fill, across all assets. */
function pendingBuySpends(): bigint {
  let s = 0n;
  for (const a of ASSETS) {
    const p = states.get(a)!.pending;
    if (p !== null && p.side === 'buy') s += p.amount;
  }
  return s;
}

/**
 * Settle this asset's pending order against the line just received: it filled
 * at this candle's open only when this is the very next step. A line arriving
 * later means the order was rejected and the position is unchanged. A buy
 * whose quantity floors to 0 is rejected at the fill and takes no BTC.
 */
function settle(st: AssetState, t: number, open: bigint): void {
  const p = st.pending;
  if (p === null) return;
  st.pending = null;
  if (t !== p.t + STEP_MS) return; // rejected (no candle at the next step).
  if (p.side === 'buy') {
    const q = ((p.amount * FEE_NUM) / FEE_DEN) * PBTC / open;
    if (q === 0n) return; // rejected (zero quantity at the fill).
    btc -= p.amount;
    st.qty += q;
    st.held = true;
  } else {
    const gross = (p.amount * open) / PBTC;
    btc += (gross * FEE_NUM) / FEE_DEN;
    st.qty -= p.amount;
    if (st.qty <= 0n) {
      st.qty = 0n;
      st.held = false;
    }
  }
}

/** The 48-candle return test: is close now above close 48 candles ago by more than num/1000? */
function aboveLookback(st: AssetState, close: bigint, num: bigint): boolean {
  const n = st.closes.length;
  if (n <= LOOKBACK) return false;
  const then = st.closes[n - 1 - LOOKBACK]!;
  return close * 1000n > then * num;
}

/** The decision for one candle line. */
function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !ASSETS.includes(asset as (typeof ASSETS)[number]) ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const st = states.get(asset)!;
  const o = BigInt(open);
  const k = BigInt(close);
  if (t0 === null) t0 = t as number;
  const step = Math.floor(((t as number) - t0) / STEP_MS);

  settle(st, t as number, o);
  latest.set(asset, k);
  st.closes.push(k);
  if (step >= LAST_STEP) return HOLD; // an order decided on the last step never fills.

  if (st.held) {
    if (k > st.peak) st.peak = k;
    // Exit at the higher of the trailing stop and the hard stop.
    if (k * 100n < st.peak * TRAIL_NUM || k * 100n < st.entry * HARD_NUM) {
      st.pending = { side: 'sell', amount: st.qty, t: t as number };
      return `{"action":"sell","pct":${SELL_PCT}}\n`;
    }
    return HOLD;
  }

  if (aboveLookback(st, k, ENTER_NUM)) {
    const spend = (equity() * BigInt(BUY_PCT)) / 100n;
    if (spend > 0n && spend <= btc - pendingBuySpends()) {
      st.pending = { side: 'buy', amount: spend, t: t as number };
      st.entry = k;
      st.peak = k;
      return `{"action":"buy","pct":${BUY_PCT}}\n`;
    }
  }
  return HOLD;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and a
 * last line with no newline is yielded too. Each is answered before the next
 * is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
