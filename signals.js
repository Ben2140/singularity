'use strict';

// Experimental short-term pressure signal. It is an unproven heuristic, so every call is scored against the price 15 minutes later.
const SIGNAL_THRESHOLD = 0.5;
const SIGNAL_HORIZON_MS = 15 * 60000;
const SIGNAL_GRACE_MS = 3 * 60000;
const SIGNAL_MIN_MOVE_PCT = 0.1;
const SIGNAL_CACHE_KEY = 'wickbreaker-signals-v1';
const SIGNAL_BULLISH = /\b(surg\w*|soar\w*|rall(y|ies|ied)|breakout|all[- ]time high|approv\w*|inflows?|accumulat\w*|partnership|listing|buyback|upgrade[sd]?)\b/i;
const SIGNAL_BEARISH = /\b(crash\w*|plunge\w*|dump\w*|hack\w*|exploit\w*|lawsuit|sues?|sued|ban(s|ned)?|outflows?|delist\w*|liquidat\w*|sell[- ]?off|downgrade\w*|reject\w*)\b/i;

const signalClamp = value => Math.max(-1, Math.min(1, value));

// Price move over 15 minutes relative to the last hour's noise, weighted up when volume expands.
function signalTicks(candles) {
  if (candles.length < 30) return null;
  const returns = candles.slice(1).map((candle, i) => candle.close / candles[i].close - 1);
  const deviation = Math.sqrt(returns.reduce((sum, value) => sum + value * value, 0) / returns.length);
  const move = candles.at(-1).close / candles.at(-16).close - 1;
  const average = rows => rows.reduce((sum, row) => sum + row.volume, 0) / rows.length;
  const baseline = average(candles.slice(0, -5));
  const volume = baseline > 0 ? average(candles.slice(-5)) / baseline : 1;
  const momentum = deviation > 0 ? signalClamp(move / (deviation * Math.sqrt(15) * 2)) : 0;
  return { score: signalClamp(momentum * Math.max(0.5, Math.min(1.5, volume))), move, volume };
}
function scoreSignal({ candles, liquidations = [], headlines = [] }) {
  const ticks = signalTicks(candles);
  if (!ticks) return null;
  const shorts = liquidations.filter(row => row.side === 'SHORT'), longs = liquidations.filter(row => row.side === 'LONG');
  const sum = rows => rows.reduce((total, row) => total + row.notional, 0);
  const total = sum(shorts) + sum(longs);
  // Small totals carry little weight, so one tiny liquidation cannot trigger a call.
  const squeeze = total ? (sum(shorts) - sum(longs)) / total * Math.min(1, total / 250000) : 0;
  const bullish = headlines.filter(title => SIGNAL_BULLISH.test(title) && !SIGNAL_BEARISH.test(title)).length;
  const bearish = headlines.filter(title => SIGNAL_BEARISH.test(title) && !SIGNAL_BULLISH.test(title)).length;
  const news = signalClamp((bullish - bearish) / 2);
  const score = signalClamp(0.5 * ticks.score + 0.3 * squeeze + 0.2 * news);
  const reasons = [`${ticks.move >= 0 ? '+' : ''}${(ticks.move * 100).toFixed(2)}% in 15m on ${ticks.volume.toFixed(1)}x volume`];
  if (total) reasons.push(`liquidated ${shorts.length} short / ${longs.length} long`);
  if (headlines.length) reasons.push(`${headlines.length} news/social mention${headlines.length === 1 ? '' : 's'} (${bullish} bullish, ${bearish} bearish)`);
  return { score, direction: score >= SIGNAL_THRESHOLD ? 'PUMP' : score <= -SIGNAL_THRESHOLD ? 'DUMP' : null, reasons };
}
// Settles calls that reached their horizon. Calls missed while the page was closed are dropped, not guessed.
function settleSignals(state, prices, now = Date.now()) {
  state.open = state.open.filter(call => {
    const age = now - call.time, price = prices.get(call.coin);
    if (age < SIGNAL_HORIZON_MS) return true;
    if (age > SIGNAL_HORIZON_MS + SIGNAL_GRACE_MS) return false;
    if (!(price > 0)) return true;
    const move = (price / call.price - 1) * 100 * (call.direction === 'PUMP' ? 1 : -1);
    state.total++;
    if (move >= SIGNAL_MIN_MOVE_PCT) state.hits++;
    return false;
  });
  return state;
}
function signalRecordText({ hits, total }) {
  return total ? `Track record on this device: ${hits}/${total} (${Math.round(hits / total * 100)}%) moved ≥${SIGNAL_MIN_MOVE_PCT}% as called within 15m.`
    : 'Track record on this device: no completed calls yet.';
}
function loadSignalState() {
  const saved = feedCache.read(SIGNAL_CACHE_KEY);
  return saved && Array.isArray(saved.open) && Number.isFinite(saved.hits) && Number.isFinite(saved.total) ? saved : { open: [], hits: 0, total: 0 };
}
async function loadSignalCandles(item, now) {
  const start = now - 60 * 60000;
  if (item.source === 'Hyperliquid') {
    const rows = await hlInfo({ type: 'candleSnapshot', req: { coin: item.record.coin, interval: '1m', startTime: start, endTime: now } });
    return rows.map(row => ({ close: Number(row.c), volume: Number(row.v) }));
  }
  const rows = await getJSON(`${BINANCE_API}/fapi/v1/klines?symbol=${encodeURIComponent(item.record.symbol)}&interval=1m&limit=60`);
  return rows.map(row => ({ close: Number(row[4]), volume: Number(row[5]) }));
}
let signalBusy = false;
async function refreshSignals() {
  if (signalBusy || document.visibilityState === 'hidden' || !currentMarketTopAssets.length) return;
  signalBusy = true;
  try {
    const now = Date.now();
    const results = await Promise.allSettled(currentMarketTopAssets.map(async coin => {
      const item = latestItems.get(coin);
      if (!item) return null;
      const signal = scoreSignal({
        candles: (await loadSignalCandles(item, now)).filter(candle => candle.close > 0 && candle.volume >= 0),
        liquidations: liqLog.filter(row => row.coin.toUpperCase() === coin.toUpperCase() && now - row.time <= LIQ_VOL_WINDOW_MS),
        headlines: recentStories.filter(story => now - story.time <= 60 * 60000 && matchSymbols(story.title, [coin]).length).map(story => story.title)
      });
      return signal && { coin, ...signal };
    }));
    const signals = results.filter(result => result.status === 'fulfilled' && result.value).map(result => result.value);
    const prices = new Map([...latestItems].map(([coin, item]) => [coin, item.record.price]));
    const state = settleSignals(loadSignalState(), prices, Date.now());
    const calls = signals.filter(signal => signal.direction).sort((a, b) => Math.abs(b.score) - Math.abs(a.score)).slice(0, 3);
    for (const call of calls) {
      if (!state.open.some(open => open.coin === call.coin)) state.open.push({ coin: call.coin, direction: call.direction, price: prices.get(call.coin), time: Date.now() });
    }
    feedCache.write(SIGNAL_CACHE_KEY, state);
    renderSignals(calls, state, signals.length);
  } finally { signalBusy = false; }
}
function renderSignals(calls, state, scanned) {
  const rows = calls.map(call => {
    const row = document.createElement('p');
    row.className = `signal-row ${call.direction.toLowerCase()}`;
    const name = document.createElement('b');
    name.textContent = `${call.direction === 'PUMP' ? '▲' : '▼'} $${call.coin} ${call.direction} PRESSURE · ${Math.round(Math.abs(call.score) * 100)}/100`;
    const why = document.createElement('span');
    why.textContent = call.reasons.join(' · ');
    row.append(name, why);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'live-empty';
    empty.textContent = scanned ? 'No strong pump or dump pressure on the Top Tickers right now.' : 'Signal data unavailable; retrying.';
    rows.push(empty);
  }
  document.querySelector('#signal-list').replaceChildren(...rows);
  document.querySelector('#signal-record').textContent = signalRecordText(state);
}

if (typeof module !== 'undefined') module.exports = { signalTicks, scoreSignal, settleSignals, signalRecordText };
if (typeof document !== 'undefined') {
  // The first pass waits for the market ranking and headlines to load.
  setTimeout(refreshSignals, 20000);
  setInterval(refreshSignals, 60000);
}
