// Coral Panda Theta — live paper-trading options bot for make.fun
// predicted-options-all-week-01 on predicted.gg (no real money; $100k paper).
//
// Scoring is annualized MPPM(gamma=10) over five NYSE trading-day splits,
// which penalizes variance steeply, so this bot does not buy naked lottery
// options. It builds one diversified, defined-risk book and then mostly
// leaves it alone:
//
//   * US listed (Jan 15 2027 expiry, regular session only): call debit
//     spreads on IWM / GLD / TLT plus put credit spreads on SPY / QQQ.
//     One contract each — whole-contract sizing is coarse, so the strikes
//     are chosen to keep each spread's delta a small slice of equity.
//   * Deribit crypto (Jan 29 2027 expiry, 24/7, fractional sizing): BTC and
//     ETH call debit spreads paired with put credit spreads (a winged
//     risk-reversal shape). The short put spreads collect the high implied
//     vol that the long call spreads pay for, roughly balancing vega.
//
// Combined delta is roughly $35-45k on $100k paper equity across equity,
// gold, rates and crypto underlyings, targeting well under 1% daily
// portfolio volatility. Every leg is defined-risk (long wing against every
// short), so no single leg can liquidate the account.
//
// Risk exits: flatten everything if paper equity reaches +1.6% (lock the
// gain rather than gamble a split the scorer punishes for variance) or
// -1.5% (stop). Otherwise hold through the deadline; closing into the
// close would only pay spreads and fees against a mark that already counts.
//
// Every race order is tagged client_order_id "mf1.<commit8>.<n>".
// Env: CT_API_KEY, RACE_COMMIT8, STATE_FILE, POLL_SEC, DRY_RUN, ONCE,
//      TAKE_PROFIT_EQUITY, STOP_EQUITY.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const API = (process.env.PREDICTED_API_URL || process.env.CT_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY;
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const POLL_SEC = Math.max(60, Number(process.env.POLL_SEC) || 300);
const DRY = process.env.DRY_RUN === '1';
const ONCE = process.env.ONCE === '1';
const STATE_FILE = process.env.STATE_FILE || new URL('./bot-state.json', import.meta.url).pathname;
const TAKE_PROFIT = Number(process.env.TAKE_PROFIT_EQUITY) || 101600;
const STOP = Number(process.env.STOP_EQUITY) || 98500;
const RACE_END = Date.parse('2027-01-04T21:30:00Z');

// Opening book. venue "us" trades only in the NYSE regular session;
// venue "deribit" trades around the clock. qty is contracts (US) or
// coins (Deribit: 0.01 BTC / 0.1 ETH steps).
const LEGS = [
  // Deribit BTC winged risk reversal, 0.30 BTC.
  { id: 'btc-call-long', venue: 'deribit', symbol: 'BTC_USDC-29JAN27-50000-C', side: 'buy', qty: '0.30' },
  { id: 'btc-call-short', venue: 'deribit', symbol: 'BTC_USDC-29JAN27-56000-C', side: 'sell', qty: '0.30' },
  { id: 'btc-put-short', venue: 'deribit', symbol: 'BTC_USDC-29JAN27-45000-P', side: 'sell', qty: '0.30' },
  { id: 'btc-put-long', venue: 'deribit', symbol: 'BTC_USDC-29JAN27-42000-P', side: 'buy', qty: '0.30' },
  // Deribit ETH winged risk reversal, 4 ETH.
  { id: 'eth-call-long', venue: 'deribit', symbol: 'ETH_USDC-29JAN27-1600-C', side: 'buy', qty: '4.0' },
  { id: 'eth-call-short', venue: 'deribit', symbol: 'ETH_USDC-29JAN27-1850-C', side: 'sell', qty: '4.0' },
  { id: 'eth-put-short', venue: 'deribit', symbol: 'ETH_USDC-29JAN27-1400-P', side: 'sell', qty: '4.0' },
  { id: 'eth-put-long', venue: 'deribit', symbol: 'ETH_USDC-29JAN27-1250-P', side: 'buy', qty: '4.0' },
  // US call debit spreads, one contract each.
  { id: 'iwm-call-long', venue: 'us', symbol: 'IWM270115C00250000', side: 'buy', qty: '1' },
  { id: 'iwm-call-short', venue: 'us', symbol: 'IWM270115C00275000', side: 'sell', qty: '1' },
  { id: 'gld-call-long', venue: 'us', symbol: 'GLD270115C00300000', side: 'buy', qty: '1' },
  { id: 'gld-call-short', venue: 'us', symbol: 'GLD270115C00330000', side: 'sell', qty: '1' },
  { id: 'tlt-call-long', venue: 'us', symbol: 'TLT270115C00075000', side: 'buy', qty: '1' },
  { id: 'tlt-call-short', venue: 'us', symbol: 'TLT270115C00085000', side: 'sell', qty: '1' },
  // US put credit spreads, one contract each.
  { id: 'spy-put-short', venue: 'us', symbol: 'SPY270115P00690000', side: 'sell', qty: '1' },
  { id: 'spy-put-long', venue: 'us', symbol: 'SPY270115P00665000', side: 'buy', qty: '1' },
  { id: 'qqq-put-short', venue: 'us', symbol: 'QQQ270115P00620000', side: 'sell', qty: '1' },
  { id: 'qqq-put-long', venue: 'us', symbol: 'QQQ270115P00595000', side: 'buy', qty: '1' },
];

if (!DRY && !KEY) throw new Error('CT_API_KEY is required');
if (!DRY && !/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');

let state = { seq: Math.floor(Date.now() / 1000), done: {}, attempts: {}, flattened: false };
if (existsSync(STATE_FILE)) {
  try {
    const saved = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    state = { ...state, ...saved, seq: Math.max(state.seq, saved.seq || 0) };
  } catch { /* start fresh; position guard below prevents duplicate legs */ }
}
function saveState() {
  try { writeFileSync(STATE_FILE, JSON.stringify(state, null, 2)); } catch { /* non-fatal */ }
}
function log(...args) { console.log(`[${new Date().toISOString()}]`, ...args); }

async function api(path, init = {}) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(API + path, {
        ...init,
        signal: AbortSignal.timeout(30000),
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: `Bearer ${KEY}`,
        },
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
      return JSON.parse(text);
    } catch (err) {
      lastErr = err;
      // A refused order (4xx with a body) will not succeed on retry here;
      // the leg-level retry on the next cycle handles transient refusals.
      if (/^HTTP 4/.test(err.message)) throw err;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

// NYSE regular session in New York time, with a small buffer after the
// open and before the close so quotes are fresh. Jan 1 2027 is a holiday.
function usSessionOpen(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  if (['Sat', 'Sun'].includes(get('weekday')) || date === '2027-01-01') return false;
  if (date > '2027-01-04') return false;
  const mins = Number(get('hour')) * 60 + Number(get('minute'));
  return mins >= 9 * 60 + 35 && mins <= 15 * 60 + 55;
}

async function placeOrder(symbol, side, qty) {
  state.seq += 1;
  const clientOrderId = `mf1.${COMMIT8}.${state.seq}`;
  saveState();
  const body = {
    client_order_id: clientOrderId,
    symbol,
    asset_class: 'option',
    side,
    type: 'market',
    qty: String(qty),
    time_in_force: 'day',
  };
  if (DRY) { log('DRY order', JSON.stringify(body)); return { order: { status: 'dry' } }; }
  const accepted = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
  log('order', side, qty, symbol, clientOrderId, accepted.order?.status ?? 'accepted');
  return accepted;
}

async function cycle() {
  const now = Date.now();
  if (now > RACE_END + 10 * 60 * 1000) { log('race over; exiting'); return false; }

  let equity = null;
  let positions = new Map();
  if (!DRY) {
    const [account, posList] = await Promise.all([api('/v1/account'), api('/v1/positions')]);
    equity = Number(account.equity);
    for (const p of posList.items ?? []) positions.set(String(p.symbol), Number(p.qty));
    log('equity', equity.toFixed(2), 'positions', [...positions.entries()].map(([s, q]) => `${s}:${q}`).join(' ') || 'none');
  }

  const usOpen = usSessionOpen();
  const flatten = state.flattened || (equity !== null && (equity >= TAKE_PROFIT || equity <= STOP));

  if (flatten) {
    if (!state.flattened) log(`flatten trigger: equity ${equity} (TP ${TAKE_PROFIT} / stop ${STOP})`);
    state.flattened = true;
    saveState();
    // Close every option position we hold; US legs wait for the session.
    let remaining = 0;
    for (const leg of LEGS) {
      const qty = positions.get(leg.symbol) ?? 0;
      if (!qty) continue;
      if (leg.venue === 'us' && !usOpen && !DRY) { remaining += 1; continue; }
      try {
        await placeOrder(leg.symbol, qty > 0 ? 'sell' : 'buy', Math.abs(qty));
      } catch (err) {
        remaining += 1;
        log('flatten refused', leg.symbol, err.message);
      }
    }
    if (DRY) log('DRY flatten: would close all held legs');
    return remaining > 0 || now < RACE_END;
  }

  // Opening book: place each leg once, retrying refusals on later cycles.
  for (const leg of LEGS) {
    if (state.done[leg.id]) continue;
    if (leg.venue === 'us' && !usOpen && !DRY) continue;
    const held = positions.get(leg.symbol) ?? 0;
    const target = Number(leg.qty) * (leg.side === 'buy' ? 1 : -1);
    if (!DRY && ((target > 0 && held >= target) || (target < 0 && held <= target))) {
      state.done[leg.id] = true; // already on from an earlier run
      continue;
    }
    if ((state.attempts[leg.id] || 0) >= 6) continue;
    state.attempts[leg.id] = (state.attempts[leg.id] || 0) + 1;
    saveState();
    try {
      await placeOrder(leg.symbol, leg.side, leg.qty);
      state.done[leg.id] = true;
    } catch (err) {
      log('leg refused', leg.id, leg.symbol, err.message);
    }
    saveState();
  }
  const doneCount = LEGS.filter((l) => state.done[l.id]).length;
  log(`book ${doneCount}/${LEGS.length} legs placed; us session ${usOpen ? 'open' : 'closed'}`);
  return true;
}

async function main() {
  log(`Coral Panda Theta starting; dry=${DRY} poll=${POLL_SEC}s TP=${TAKE_PROFIT} stop=${STOP}`);
  for (;;) {
    let keepGoing = true;
    try { keepGoing = await cycle(); } catch (err) { log('cycle error', err.message); }
    if (ONCE || !keepGoing) break;
    await new Promise((r) => setTimeout(r, POLL_SEC * 1000));
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
