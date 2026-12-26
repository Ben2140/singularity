'use strict';

const LIQ_MIN_NOTIONAL = 10000;
const LIQ_LIMIT = 10;
const LIQ_HL_MARKETS = 100;
const LIQ_AGG_MS = 5000;
const LIQ_BYBIT_SYMBOLS = 150;
const LIQ_IMMINENT_PCT = 0.5;
const LIQ_RSI_INTERVAL = 15 * 60000;
const LIQ_RSI_PERIOD = 14;
const liqRsiCache = new Map();
const BYBIT_HOSTS = ['api.bybit.com', 'api.bytick.com'];
const BYBIT_FALLBACK = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'ADA', 'AVAX', 'LINK', 'SUI', 'LTC', 'BCH', 'DOT', 'TRX', 'NEAR', 'APT', 'ARB', 'OP', 'INJ', 'TON', 'HYPE', 'PEPE', 'WIF', 'AAVE', 'UNI', 'FIL', 'ATOM', 'TIA', 'SEI', 'ENA'].map((coin) => `${coin}USDT`);
const LIQ_HL_INFO = 'https://api.hyperliquid.xyz/info';
const liqDom = (selector) => document.querySelector(selector);
const liqState = {
  rows: [],
  filter: 'all',
  seen: new Set(),
  status: { Hyperliquid: 'WAITING', Bybit: 'WAITING', Bitget: 'WAITING' },
  note: '',
  counts: { Hyperliquid: 0, Bybit: 0, Bitget: 0 },
  closeCode: {}
};
let renderedLiqKeys = '';
const LIQ_VOL_WINDOW_MS = 5 * 60000;
const LIQ_VOL_HIGH_COIN = { count: 4, notional: 500000 };
const LIQ_VOL_HIGH_MARKET = { count: 12, notional: 2000000 };
const liqLog = [];
let liqTopAssets = new Set(typeof currentMarketTopAssets === 'undefined' ? [] : currentMarketTopAssets.map((coin) => coin.toUpperCase()));
function liqIsTop(coin) {
  return liqTopAssets.has(String(coin || '').toUpperCase());
}
function onTopLiquidationAssets(coins) {
  liqTopAssets = new Set(coins.map((coin) => coin.toUpperCase()));
  liqState.rows = liqState.rows.filter((row) => liqIsTop(row.coin));
  liqSyncFromCache();
  liqRender();
}
const LIQ_EXCHANGES = {
  Hyperliquid: { label: 'HyperLiquid', url: () => 'https://app.hyperliquid.xyz/join/CR2140', referral: '' },
  Bybit: { label: 'ByBit', url: (coin, symbol) => `https://www.bybit.com/trade/usdt/${encodeURIComponent(symbol)}`, referral: '' },
  Bitget: { label: 'BitGet', url: (coin, symbol) => `https://www.bitget.com/futures/usdt/${encodeURIComponent(symbol)}`, referral: '' }
};

function liqNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
function liqCoin(symbol) {
  return String(symbol || '').split(':').at(-1).replace(/(USDT|USDC|PERP)$/i, '');
}
// A liquidated long is closed by a sell; Bybit and Bitget report the liquidated position's side.
function liqPositionSide(side) {
  const normalized = String(side || '').toLowerCase();
  return normalized === 'buy' || normalized === 'long' ? 'LONG' : normalized === 'sell' || normalized === 'short' ? 'SHORT' : null;
}
function liqEvent(exchange, symbol, coin, side, price, notional, time) {
  const px = liqNumber(price), value = liqNumber(notional), timestamp = liqNumber(time);
  if (!coin || !side || !(px > 0) || !(value > 0)) return null;
  return { exchange, symbol, coin, side, price: px, notional: value, time: timestamp > 0 ? timestamp : Date.now() };
}
function parseBybitLiquidations(payload) {
  if (!String(payload?.topic).startsWith('allLiquidation.')) return [];
  return (Array.isArray(payload.data) ? payload.data : [payload.data]).map((item) =>
    liqEvent('Bybit', item?.s, liqCoin(item?.s), liqPositionSide(item?.S), item?.p, liqNumber(item?.p) * liqNumber(item?.v), item?.T));
}
function parseBitgetLiquidations(payload) {
  if (String(payload?.arg?.topic).toLowerCase() !== 'liquidation' || String(payload.arg.instType).toLowerCase() !== 'usdt-futures') return [];
  const records = Array.isArray(payload.data) ? payload.data : payload.data ? [payload.data] : [];
  return records.map((item) => liqEvent('Bitget', item?.symbol, liqCoin(item?.symbol), liqPositionSide(item?.side), item?.price, item?.amount, item?.ts || payload.ts));
}

// Liquidation rate over the last five minutes: a single ticker or the whole market is HIGH once its count or notional crosses a threshold.
function liqVolatility(log, now = Date.now(), exchange = 'all') {
  const recent = log.filter((entry) => now - entry.time <= LIQ_VOL_WINDOW_MS && (exchange === 'all' || entry.exchange === exchange));
  const perCoin = new Map();
  for (const entry of recent) {
    const item = perCoin.get(entry.coin) || { coin: entry.coin, count: 0, notional: 0, longs: 0, shorts: 0 };
    item.count++;
    item.notional += entry.notional;
    if (entry.side === 'LONG') item.longs++;
    if (entry.side === 'SHORT') item.shorts++;
    perCoin.set(entry.coin, item);
  }
  const hot = [...perCoin.values()].filter((item) => item.count >= LIQ_VOL_HIGH_COIN.count || item.notional >= LIQ_VOL_HIGH_COIN.notional)
    .sort((a, b) => b.notional - a.notional)[0];
  const total = recent.reduce((sum, entry) => sum + entry.notional, 0);
  const perMinute = recent.length / (LIQ_VOL_WINDOW_MS / 60000);
  const marketHigh = recent.length >= LIQ_VOL_HIGH_MARKET.count || total >= LIQ_VOL_HIGH_MARKET.notional;
  // A ticker only gets named when it drives the move; otherwise the market as a whole is volatile.
  const dominant = hot && (hot.notional >= total * 0.5 || !marketHigh);
  const side = dominant && hot.longs !== hot.shorts ? hot.longs > hot.shorts ? 'LONG' : 'SHORT' : null;
  return { level: hot || marketHigh ? 'HIGH' : 'LOW', coin: dominant ? hot.coin : null, side, perMinute, count: recent.length, notional: total };
}
function liqVolatilityText({ level, coin } = liqVolatility(liqLog, Date.now(), liqState.filter)) {
  return `${level} VOLATILITY${coin ? ` ON $${coin}` : ''}`;
}
function liqRender(newKey) {
  const volatility = liqVolatility(liqLog.filter((entry) => liqIsTop(entry.coin)), Date.now(), liqState.filter);
  const label = liqDom('#liq-volatility');
  label.textContent = liqTopAssets.size ? liqVolatilityText(volatility) : 'WAITING FOR TOP TICKERS';
  label.classList.toggle('long', volatility.side === 'LONG');
  label.classList.toggle('short', volatility.side === 'SHORT');
  const visible = liqState.rows.filter((row) => liqIsTop(row.coin) && (liqState.filter === 'all' || row.exchange === liqState.filter)).slice(0, LIQ_LIMIT);
  const list = liqDom('#liquidation-list');
  const keys = JSON.stringify([liqState.filter, liqTopAssets.size > 0, ...visible.map((row) => [liqKey(row), row.keyLevel || '', row.rsi ?? null])]);
  if (keys !== renderedLiqKeys && !visible.length) {
    const empty = document.createElement('p');
    empty.className = 'live-empty';
    empty.textContent = liqTopAssets.size ? `No top-ticker liquidations of $${LIQ_MIN_NOTIONAL.toLocaleString('en-US')} or more seen yet${liqState.filter === 'all' ? '' : ` on ${liqState.filter}`}. Listening…` : 'Waiting for Top Tickers…';
    list.replaceChildren(empty);
  } else if (keys !== renderedLiqKeys) {
    list.replaceChildren(...visible.map((row) => liqRow(row, liqKey(row) === newKey)));
  }
  renderedLiqKeys = keys;
  const live = Object.values(liqState.status).filter((value) => value.startsWith('LIVE')).length;
  liqDom('#flow-state').textContent = live ? `${live}/3 LIVE` : Object.values(liqState.status).every((value) => value === 'WAITING' || value === 'CONNECTING') ? 'CONNECTING' : 'UNAVAILABLE';
  liqDom('#liquidation-status').textContent = `${Object.entries(liqState.status).map(([name, value]) => `${name} ${value}${liqState.counts[name] ? ` · ${liqState.counts[name]} seen` : ''}`).join(' · ')}.${liqState.note ? ` ${liqState.note}` : ''}`;
}
function liqAmount(value) {
  const compact = (number, suffix) => `$${Number(number.toFixed(2)).toString()}${suffix}`;
  if (value >= 1e9) return compact(value / 1e9, 'B');
  if (value >= 1e6) return compact(value / 1e6, 'M');
  if (value >= 1e3) return compact(value / 1e3, 'K');
  return compact(value, '');
}
function liqPrice(value, digits = 2) {
  if (value >= 100) return klPrice(value);
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: value >= 1 ? digits : 6 })}`;
}
// Referral codes are appended here once configured per exchange.
function liqLink(row) {
  const exchange = LIQ_EXCHANGES[row.exchange];
  const url = new URL(exchange.url(row.coin, row.symbol));
  if (exchange.referral) new URLSearchParams(exchange.referral).forEach((value, key) => url.searchParams.set(key, value));
  return url.href;
}
function liqRow(row, isNew) {
  const article = document.createElement('article');
  article.className = `liq-row ${row.side === 'LONG' ? 'long' : 'short'}${row.imminent ? ' imminent' : ''}${isNew ? ' new-item' : ''}`;
  const line = document.createElement('p');
  const link = document.createElement('a');
  link.href = liqLink(row);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = LIQ_EXCHANGES[row.exchange].label;
  const side = row.side === 'LONG' ? 'Long' : 'Short';
  const dot = row.side === 'LONG' ? '🔴' : '🟢';
  const prefix = row.imminent
    ? `⚠️ ${dot} #${row.coin} Imminent ${side} Liquidation: ${liqAmount(row.notional)} @ ${Number(row.distance.toFixed(2))}% away (liq: `
    : `${dot} #${row.coin} Liquidated ${side}: ${liqAmount(row.notional)} at `;
  const price = document.createElement('span');
  price.className = 'liq-price';
  price.textContent = row.imminent ? liqPrice(row.liquidationPrice, 4) : liqPrice(row.price);
  const content = liqState.filter === 'all' ? line : link;
  if (liqState.filter !== 'all') link.textContent = '';
  content.append(prefix, price);
  if (row.imminent) content.append(')');
  if (liqState.filter === 'all') line.append(row.imminent ? ' ' : ' on ', link);
  else line.append(link);
  const time = document.createElement('time');
  time.dateTime = new Date(row.time).toISOString();
  time.textContent = row.cached
    ? new Date(row.time).toLocaleString()
    : new Date(row.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const rsi = liqRsiText(row.rsi);
  const level = row.keyLevel || rsi ? document.createElement('span') : null;
  if (level) {
    level.className = 'liq-level';
    if (row.keyLevel) {
      const directions = [...row.keyLevel.matchAll(/\b(High|Low)\b/g)].map((match) => match[1]);
      const direction = directions.length && directions.every((kind) => kind === directions[0]) ? directions[0] : null;
      const pin = document.createElement('span');
      pin.className = direction ? `liq-level-pin ${direction.toLowerCase()}` : 'liq-level-pin';
      pin.textContent = direction === 'High' ? '▲' : direction === 'Low' ? '▼' : '📌';
      level.append(pin, ` ${row.keyLevel}${rsi ? ` (${rsi})` : ''}`);
    } else level.textContent = rsi;
  }
  article.append(line, ...(level ? [level] : []), time);
  return article;
}
function liqKey(event) {
  return event.imminent ? `imminent:${event.user}:${event.symbol}:${Math.floor(event.time / 300000)}` : `${event.exchange}:${event.symbol}:${event.side}:${event.price}:${Math.round(event.notional)}:${event.time}`;
}
function liqLimitRows(rows) {
  const counts = {};
  return rows.sort((a, b) => b.time - a.time).filter((row) => {
    counts[row.exchange] = (counts[row.exchange] || 0) + 1;
    return counts[row.exchange] <= LIQ_LIMIT;
  });
}
function addLiquidation(event) {
  if (!event || !liqIsTop(event.coin) || !(event.notional >= LIQ_MIN_NOTIONAL) || Date.now() - event.time > 5 * 60000) return;
  liqSyncFromCache();
  const key = liqKey(event);
  if (liqState.seen.has(key)) return;
  liqState.seen.add(key);
  if (liqState.seen.size > 2000) liqState.seen.delete(liqState.seen.values().next().value);
  liqState.rows.push(event);
  liqState.rows = liqLimitRows(liqState.rows);
  if (!event.imminent) {
    liqLog.push({ exchange: event.exchange, coin: event.coin, side: event.side, notional: event.notional, time: Date.now() });
    while (liqLog.length && Date.now() - liqLog[0].time > LIQ_VOL_WINDOW_MS) liqLog.shift();
  }
  liqPersist();
  liqRender(key);
  if (!event.imminent) {
    liqAttachKeyLevel(event);
    liqAttachRsi(event);
  }
}
function liqPersist() {
  const rows = new Map(liqCachedRows(feedCache.read('wickbreaker-liquidations-v1')).filter((row) => liqIsTop(row.coin)).map((row) => [liqKey(row), row]));
  for (const row of liqState.rows.filter((item) => !item.imminent)) {
    const previous = rows.get(liqKey(row));
    rows.set(liqKey(row), { ...previous, ...row, keyLevel: row.keyLevel || previous?.keyLevel, rsi: row.rsi ?? previous?.rsi });
  }
  feedCache.write('wickbreaker-liquidations-v1', liqLimitRows([...rows.values()]).map(({ exchange, symbol, coin, side, price, notional, time, keyLevel, rsi }) =>
    ({ exchange, symbol, coin, side, price, notional, time, ...(keyLevel ? { keyLevel } : {}), ...(Number.isFinite(rsi) ? { rsi } : {}) })));
}
function liqRsiText(rsi) {
  if (!Number.isFinite(rsi) || rsi < 0 || rsi > 100) return '';
  const label = rsi > 90 ? 'Extreme Overbought' : rsi > 75 ? 'Overbought'
    : rsi < 15 ? 'Extreme Oversold' : rsi < 25 ? 'Oversold' : '';
  const rounded = Number(rsi.toFixed(2));
  const crossesThreshold = (rsi > 90 && rounded <= 90) || (rsi > 75 && rounded <= 75)
    || (rsi < 15 && rounded >= 15) || (rsi < 25 && rounded >= 25);
  return label ? `15m RSI at ≈ ${crossesThreshold ? rsi : rounded}, ${label}` : '';
}
function liqCalculateRsi(candles, time, eventPrice) {
  const end = Math.floor(time / LIQ_RSI_INTERVAL) * LIQ_RSI_INTERVAL;
  const rows = candles.map((row) => ({ time: Number(row.time), close: Number(row.close) }))
    .filter((row) => Number.isFinite(row.time) && row.time % LIQ_RSI_INTERVAL === 0 && row.time < end && Number.isFinite(row.close) && row.close > 0)
    .sort((a, b) => a.time - b.time);
  if (rows.length <= LIQ_RSI_PERIOD || rows.at(-1).time !== end - LIQ_RSI_INTERVAL
    || rows.some((row, i) => i > 0 && row.time - rows[i - 1].time !== LIQ_RSI_INTERVAL)) throw new Error('Insufficient or incomplete 15-minute candles');
  if (eventPrice !== undefined) {
    if (!Number.isFinite(eventPrice) || !(eventPrice > 0)) throw new Error('Invalid liquidation price for RSI');
    rows.push({ time: end, close: eventPrice });
  }
  let gain = 0, loss = 0;
  for (let i = 1; i < rows.length; i++) {
    const change = rows[i].close - rows[i - 1].close;
    if (i <= LIQ_RSI_PERIOD) { gain += Math.max(change, 0); loss += Math.max(-change, 0); }
    else {
      gain = (gain * (LIQ_RSI_PERIOD - 1) + Math.max(change, 0)) / LIQ_RSI_PERIOD;
      loss = (loss * (LIQ_RSI_PERIOD - 1) + Math.max(-change, 0)) / LIQ_RSI_PERIOD;
    }
    if (i === LIQ_RSI_PERIOD) { gain /= LIQ_RSI_PERIOD; loss /= LIQ_RSI_PERIOD; }
  }
  return gain === 0 && loss === 0 ? 50 : loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
}
function loadLiquidationRsi(event) {
  if (!Number.isFinite(event.price) || !(event.price > 0)) return Promise.reject(new Error('Invalid liquidation price for RSI'));
  const end = Math.floor(event.time / LIQ_RSI_INTERVAL) * LIQ_RSI_INTERVAL;
  const key = `${event.exchange}|${event.symbol}|${end}`;
  if (liqRsiCache.has(key)) return liqRsiCache.get(key).then((rows) => liqCalculateRsi(rows, event.time, event.price));
  const promise = (async () => {
    let rows;
    if (event.exchange === 'Hyperliquid') {
      const data = await liqJSON(LIQ_HL_INFO, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'candleSnapshot', req: { coin: event.symbol, interval: '15m', startTime: end - 200 * LIQ_RSI_INTERVAL, endTime: end - 1 } }) });
      if (!Array.isArray(data)) throw new Error('Unexpected Hyperliquid candle response');
      rows = data.map((row) => ({ time: row.t, close: row.c }));
    } else if (event.exchange === 'Bybit') {
      let data;
      for (const host of BYBIT_HOSTS) {
        try {
          data = await liqJSON(`https://${host}/v5/market/kline?category=linear&symbol=${encodeURIComponent(event.symbol)}&interval=15&end=${end - 1}&limit=200`);
          if (data?.retCode !== 0 || !Array.isArray(data.result?.list)) throw new Error('Unexpected Bybit candle response');
          break;
        } catch (error) { console.warn(`Bybit RSI candles unavailable from ${host}`, error); data = null; }
      }
      if (!data) throw new Error('Bybit RSI candles unavailable');
      rows = data.result.list.map((row) => ({ time: row[0], close: row[4] }));
    } else if (event.exchange === 'Bitget') {
      const data = await liqJSON(`https://api.bitget.com/api/v2/mix/market/candles?symbol=${encodeURIComponent(event.symbol)}&productType=USDT-FUTURES&granularity=15m&endTime=${end - 1}&limit=200`);
      if (data?.code !== '00000' || !Array.isArray(data.data)) throw new Error('Unexpected Bitget candle response');
      rows = data.data.map((row) => ({ time: row[0], close: row[4] }));
    } else throw new Error('Unsupported RSI exchange');
    return rows;
  })().catch((error) => { if (liqRsiCache.get(key) === promise) liqRsiCache.delete(key); throw error; });
  liqRsiCache.set(key, promise);
  if (liqRsiCache.size > 200) liqRsiCache.delete(liqRsiCache.keys().next().value);
  return promise.then((rows) => liqCalculateRsi(rows, event.time, event.price));
}
async function liqAttachRsi(event) {
  try {
    const rsi = await loadLiquidationRsi(event);
    if (!liqRsiText(rsi)) return;
    event.rsi = rsi;
    liqPersist();
    liqRender();
  } catch (error) { console.warn('Liquidation RSI unavailable', error); }
}
// Looks up the market's daily/weekly levels and annotates the alert when the liquidation price lands on one.
async function liqAttachKeyLevel(event) {
  try {
    const ids = event.exchange === 'Hyperliquid' ? { hl: event.symbol } : { hl: event.coin, binance: event.symbol };
    const match = matchKeyLevels(event.price, extendKeyLevels(await loadKeyLevels(ids), event.price));
    if (!match || event.keyLevel === match.text) return;
    event.keyLevel = match.text;
    liqPersist();
    liqRender();
  } catch (error) { console.warn('Key level lookup failed', error); }
}
function liqSetStatus(name, value) {
  liqState.status[name] = value;
  liqRender();
}

// Reconnecting WebSocket with exponential backoff; `onOpen` runs on every open. A watchdog and `liqReconnectAll`
// replace sockets that a backgrounded mobile tab left open but silent.
const liqReconnectors = [];
let liqSuspended = false;
function liqSocket(name, { url, onOpen, onMessage, heartbeat, heartbeatMs = 20000, isPong, onError }) {
  let retries = 0, current = 0, timer, retryTimer, socket, lastMessage = Date.now();
  function connect() {
    const id = ++current;
    clearInterval(timer);
    if (retryTimer) clearTimeout(retryTimer);
    liqSetStatus(name, 'CONNECTING');
    const retry = () => {
      if (id !== current) return;
      clearInterval(timer);
      liqSetStatus(name, liqState.closeCode[name] ? `RETRYING (code ${liqState.closeCode[name]})` : 'RETRYING');
      retryTimer = setTimeout(connect, Math.min(30000, 1000 * 2 ** retries++));
    };
    lastMessage = Date.now();
    try {
      socket = new WebSocket(typeof url === 'function' ? url(retries) : url);
    } catch (error) {
      console.warn(`${name} liquidation feed unavailable`, error);
      retry();
      return;
    }
    const mine = socket;
    mine.addEventListener('open', () => {
      if (id !== current) return;
      retries = 0;
      onOpen(mine);
      if (heartbeat) timer = setInterval(() => { if (mine.readyState === 1) mine.send(heartbeat); }, heartbeatMs);
    });
    mine.addEventListener('message', (message) => {
      if (id !== current || liqSuspended || document.visibilityState === 'hidden') return;
      lastMessage = Date.now();
      if (isPong?.(message.data)) return;
      let payload;
      try { payload = JSON.parse(message.data); } catch (error) { return; }
      if (payload.event === 'error' || (payload.op === 'subscribe' && payload.success === false)) {
        if (onError?.(payload, mine)) return;
        liqSetStatus(name, 'SUBSCRIPTION FAILED');
        console.warn(`${name} liquidation subscription failed`, payload);
        return;
      }
      onMessage(payload, mine);
    });
    mine.addEventListener('close', (event) => { if (id !== current) return; liqState.closeCode[name] = event?.code; retry(); });
  }
  liqReconnectors.push({
    silentMs: () => Date.now() - lastMessage,
    reconnect: () => { const old = socket; retries = 0; connect(); try { old?.close(); } catch (error) { /* already closed */ } },
    expectsTraffic: Boolean(heartbeat)
  });
  connect();
}
function liqReconnectAll(maxSilentMs) {
  liqReconnectors.forEach((item) => { if (item.expectsTraffic && item.silentMs() > maxSilentMs) item.reconnect(); });
}

async function liqJSON(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
function liqHyperliquidInfo(body) {
  return liqJSON(LIQ_HL_INFO, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
async function discoverHyperliquidMarkets() {
  let names = [];
  try {
    const dexes = await liqHyperliquidInfo({ type: 'perpDexs' });
    names = dexes.filter((dex) => dex && typeof dex.name === 'string' && dex.name).map((dex) => dex.name);
  } catch (error) { console.warn('Hyperliquid builder DEX discovery unavailable', error); }
  const results = await Promise.allSettled(['', ...names].map(async (name) => {
    const response = await liqHyperliquidInfo(name ? { type: 'metaAndAssetCtxs', dex: name } : { type: 'metaAndAssetCtxs' });
    if (!Array.isArray(response?.[0]?.universe) || !Array.isArray(response[1])) throw new Error('Unexpected market response');
    return response[0].universe.map((asset, index) => ({ coin: asset.name, volume: liqNumber(response[1][index]?.dayNtlVlm) }));
  }));
  const markets = results.filter((result) => result.status === 'fulfilled').flatMap((result) => result.value)
    .filter((market) => typeof market.coin === 'string' && market.volume > 0);
  if (!markets.length) throw new Error('No eligible markets');
  return markets.sort((a, b) => b.volume - a.volume).slice(0, LIQ_HL_MARKETS).map((market) => market.coin);
}
// Samples accounts behind large trades and alerts when a position nears its liquidation price. A partial, estimated view.
function createImminentScanner({ fetchState, onAlert, now = Date.now }) {
  const MAX_QUEUE = 100, FRESH_MS = 60000, COOLDOWN_MS = 300000;
  const queue = new Map(), snapshots = new Map(), marks = new Map(), alerted = new Map(), positionsByCoin = new Map();
  let busy = false;
  const dexOf = (coin) => (String(coin).includes(':') ? String(coin).split(':')[0] : '');
  function removeSnapshot(key) {
    const snapshot = snapshots.get(key);
    if (!snapshot) return;
    for (const position of snapshot.positions) {
      const keys = positionsByCoin.get(position.coin);
      keys?.delete(key);
      if (!keys?.size) positionsByCoin.delete(position.coin);
    }
    snapshots.delete(key);
  }
  function addUser(user, coin, notional = 0) {
    if (!user) return;
    const key = `${user}|${dexOf(coin)}`;
    if (queue.has(key) || snapshots.has(key) && now() - snapshots.get(key).time < FRESH_MS) return;
    if (queue.size >= MAX_QUEUE) {
      const smallest = [...queue].reduce((a, b) => (b[1] < a[1] ? b : a));
      if (smallest[1] >= notional) return;
      queue.delete(smallest[0]);
    }
    queue.set(key, notional);
  }
  function check(key) {
    const snapshot = snapshots.get(key);
    if (!snapshot || now() - snapshot.time > FRESH_MS) return;
    for (const position of snapshot.positions) {
      const mark = marks.get(position.coin);
      if (!mark || now() - mark.time > FRESH_MS) continue;
      const distance = Math.abs(mark.price - position.liquidationPx) / mark.price * 100;
      const passed = position.size > 0 ? mark.price < position.liquidationPx : mark.price > position.liquidationPx;
      const notional = Math.abs(position.size) * mark.price;
      const id = `${snapshot.user}:${position.coin}`;
      if (passed || distance > LIQ_IMMINENT_PCT || notional < LIQ_MIN_NOTIONAL || now() - (alerted.get(id) || 0) < COOLDOWN_MS) continue;
      alerted.set(id, now());
      onAlert({ user: snapshot.user, symbol: position.coin, coin: liqCoin(position.coin), side: position.size > 0 ? 'LONG' : 'SHORT', price: mark.price, notional, distance, liquidationPrice: position.liquidationPx, time: now() });
    }
  }
  function setMark(coin, price) {
    if (!(price > 0)) return;
    marks.set(coin, { price, time: now() });
    for (const key of positionsByCoin.get(coin) || []) check(key);
  }
  async function tick() {
    if (busy || !queue.size) return;
    const [key] = [...queue].reduce((a, b) => (b[1] > a[1] ? b : a));
    queue.delete(key);
    const [user, dex] = key.split('|');
    busy = true;
    try {
      const state = await fetchState(user, dex);
      const positions = (state?.assetPositions || []).map((item) => item.position).filter((position) => position && liqNumber(position.liquidationPx) > 0 && liqNumber(position.szi) !== 0)
        .map((position) => ({ coin: position.coin, size: liqNumber(position.szi), liquidationPx: liqNumber(position.liquidationPx) }));
      removeSnapshot(key);
      snapshots.set(key, { user, positions, time: now() });
      for (const position of positions) {
        if (!positionsByCoin.has(position.coin)) positionsByCoin.set(position.coin, new Set());
        positionsByCoin.get(position.coin).add(key);
      }
      if (snapshots.size > 300) removeSnapshot(snapshots.keys().next().value);
      check(key);
    } catch (error) { console.warn('Imminent liquidation scan failed', error); } finally { busy = false; }
  }
  return { addUser, setMark, tick };
}
async function startHyperliquid() {
  let coins;
  for (let delay = 5000; ; delay = Math.min(60000, delay * 2)) {
    try { coins = await discoverHyperliquidMarkets(); break; } catch (error) {
      console.warn('Hyperliquid markets unavailable', error);
      liqSetStatus('Hyperliquid', 'UNAVAILABLE');
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  // A liquidation is often split across many small fills, so sum them per account and coin.
  const lastFills = new Map(), reported = new Map();
  const classifier = createEventClassifier({
    minNotional: LIQ_MIN_NOTIONAL,
    intervalMs: 1500,
    fetchFills: async (user, time) => {
      const fills = await liqHyperliquidInfo({ type: 'userFillsByTime', user, startTime: Math.max(0, time - 5000) });
      lastFills.set(user.toLowerCase(), fills);
      if (lastFills.size > 50) lastFills.delete(lastFills.keys().next().value);
      return fills;
    },
    onStatus: (text) => { liqState.note = text; liqRender(); },
    onEvent: (event) => {
      if (event.kind !== 'LIQUIDATION') return;
      const group = `${event.user}:${event.coin}`;
      if (Date.now() - (reported.get(group) || 0) < 2 * LIQ_AGG_MS) return;
      const parts = (lastFills.get(event.user) || []).filter((fill) => fill.coin === event.coin && String(fill.liquidation?.liquidatedUser).toLowerCase() === event.user && Math.abs(liqNumber(fill.time) - event.time) <= 2 * LIQ_AGG_MS);
      const notional = parts.reduce((sum, fill) => sum + liqNumber(fill.px) * liqNumber(fill.sz), 0) || event.notional;
      const size = parts.reduce((sum, fill) => sum + liqNumber(fill.sz), 0);
      reported.set(group, Date.now());
      if (reported.size > 500) reported.delete(reported.keys().next().value);
      addLiquidation({ exchange: 'Hyperliquid', symbol: event.coin, coin: liqCoin(event.coin), side: event.side, price: size > 0 ? notional / size : event.price, notional, time: event.time });
    }
  });
  classifier.reset();
  setInterval(() => { if (!liqSuspended && document.visibilityState !== 'hidden') classifier.tick(); }, 500);
  const scanner = createImminentScanner({
    fetchState: (user, dex) => liqHyperliquidInfo(dex ? { type: 'clearinghouseState', user, dex } : { type: 'clearinghouseState', user }),
    onAlert: (alert) => addLiquidation({ ...alert, exchange: 'Hyperliquid', imminent: true })
  });
  setInterval(() => { if (!liqSuspended && document.visibilityState !== 'hidden') scanner.tick(); }, 1000);
  const seenTrades = new Set(), pending = new Map();
  // Sums a taker's small trades in a market over a short window so split liquidations reach the classifier.
  function submitTrade(trade) {
    const taker = trade.side === 'B' ? trade.users?.[0] : trade.side === 'A' ? trade.users?.[1] : null;
    if (typeof taker !== 'string') { classifier.add(trade); return; }
    const key = `${taker}:${trade.coin}:${trade.side}`, entry = pending.get(key);
    if (!entry || trade.time - entry.start > LIQ_AGG_MS) pending.set(key, { start: trade.time, total: trade.notional, best: trade, sent: false });
    else { entry.total += trade.notional; if (trade.notional > entry.best.notional) entry.best = trade; }
    const current = pending.get(key);
    if (!current.sent && current.total >= LIQ_MIN_NOTIONAL) {
      current.sent = true;
      classifier.add({ ...current.best, notional: current.total });
    }
    if (pending.size > 2000) pending.delete(pending.keys().next().value);
  }
  liqSocket('Hyperliquid', {
    url: 'wss://api.hyperliquid.xyz/ws',
    heartbeat: JSON.stringify({ method: 'ping' }),
    heartbeatMs: 30000,
    onOpen: (socket) => {
      for (const coin of coins) socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin } }));
      liqSetStatus('Hyperliquid', `LIVE (${coins.length} markets)`);
    },
    onMessage: (payload) => {
      if (payload.channel !== 'trades' || !Array.isArray(payload.data)) return;
      for (const trade of payload.data) {
        if (!liqIsTop(liqCoin(trade?.coin))) continue;
        const price = liqNumber(trade?.px), size = liqNumber(trade?.sz), time = liqNumber(trade?.time);
        const id = `${trade?.coin}:${trade?.tid}`;
        if (!(price > 0 && size > 0) || time < Date.now() - 15000 || seenTrades.has(id)) continue;
        seenTrades.add(id);
        if (seenTrades.size > 10000) seenTrades.delete(seenTrades.values().next().value);
        scanner.setMark(trade.coin, price);
        if (price * size >= LIQ_MIN_NOTIONAL) (Array.isArray(trade.users) ? trade.users : []).forEach((user) => scanner.addUser(user, trade.coin, price * size));
        submitTrade({ tid: trade.tid, coin: trade.coin, side: trade.side, price, notional: price * size, time, users: trade.users });
      }
    }
  });
}
async function loadBybitSymbols() {
  for (const host of BYBIT_HOSTS) {
    try {
      const response = await liqJSON(`https://${host}/v5/market/tickers?category=linear`);
      if (response?.retCode !== 0 || !Array.isArray(response.result?.list)) throw new Error('Unexpected ticker response');
      const symbols = response.result.list.filter((item) => /USDT$/.test(item.symbol) && liqNumber(item.turnover24h) > 0)
        .sort((a, b) => liqNumber(b.turnover24h) - liqNumber(a.turnover24h)).slice(0, LIQ_BYBIT_SYMBOLS).map((item) => item.symbol);
      if (symbols.length) return { symbols, source: '' };
    } catch (error) { console.warn(`Bybit symbols unavailable from ${host}`, error); }
  }
  return { symbols: BYBIT_FALLBACK, source: 'built-in list' };
}
async function startBybit() {
  const { symbols, source } = await loadBybitSymbols();
  let acked = 0, rejected = 0;
  const status = () => liqSetStatus('Bybit', `LIVE (${acked} symbols${source ? `, ${source}` : ''}${rejected ? `, ${rejected} rejected` : ''})`);
  liqSocket('Bybit', {
    url: (retries) => `wss://${['stream.bybit.com', 'stream.bytick.com'][retries % 2]}/v5/public/linear`,
    heartbeat: JSON.stringify({ op: 'ping' }),
    heartbeatMs: 20000,
    onOpen: (socket) => {
      acked = 0;
      rejected = 0;
      liqSetStatus('Bybit', 'SUBSCRIBING');
      for (let i = 0; i < symbols.length; i += 50) {
        const batch = symbols.slice(i, i + 50);
        socket.send(JSON.stringify({ op: 'subscribe', req_id: `batch:${batch.join(',')}`, args: batch.map((symbol) => `allLiquidation.${symbol}`) }));
      }
    },
    // A rejected batch is retried one symbol at a time so a single bad symbol cannot drop the rest.
    onError: (payload, socket) => {
      const id = String(payload.req_id || '');
      if (id.startsWith('batch:')) {
        for (const symbol of id.slice(6).split(',')) socket.send(JSON.stringify({ op: 'subscribe', req_id: `single:${symbol}`, args: [`allLiquidation.${symbol}`] }));
        return true;
      }
      if (id.startsWith('single:')) { rejected++; status(); return true; }
      return false;
    },
    onMessage: (payload) => {
      if (payload.op === 'subscribe' && payload.success) {
        const id = String(payload.req_id || '');
        acked += id.startsWith('batch:') ? id.slice(6).split(',').length : 1;
        status();
        return;
      }
      const events = parseBybitLiquidations(payload);
      liqState.counts.Bybit += events.length;
      events.forEach(addLiquidation);
    }
  });
}
function startBitget() {
  liqSocket('Bitget', {
    url: 'wss://ws.bitget.com/v3/ws/public',
    heartbeat: 'ping',
    isPong: (data) => data === 'pong',
    onOpen: (socket) => {
      socket.send(JSON.stringify({ op: 'subscribe', args: [{ instType: 'usdt-futures', topic: 'liquidation' }] }));
      liqSetStatus('Bitget', 'LIVE');
    },
    onMessage: (payload) => {
      const events = parseBitgetLiquidations(payload);
      liqState.counts.Bitget += events.length;
      events.forEach(addLiquidation);
    }
  });
}

function liqCachedRows(raw) {
  if (!Array.isArray(raw)) return [];
  return liqLimitRows(raw.filter((row) => row && Object.hasOwn(LIQ_EXCHANGES, row.exchange)
    && typeof row.symbol === 'string' && typeof row.coin === 'string' && ['LONG', 'SHORT'].includes(row.side)
    && Number.isFinite(row.price) && row.price > 0 && Number.isFinite(row.notional) && row.notional >= LIQ_MIN_NOTIONAL
    && Number.isFinite(row.time) && row.time > 0 && row.time <= Date.now() + 60000 && !row.imminent))
    .map((row) => ({ ...row, rsi: Number.isFinite(row.rsi) && row.rsi >= 0 && row.rsi <= 100 ? row.rsi : undefined, keyLevel: typeof row.keyLevel === 'string' ? row.keyLevel.slice(0, 200)
      .replace(/^New Key Level(s?): /, 'Key Level$1: New ')
      .replace(/\bNew (Daily|Weekly)\/New (Daily|Weekly) (High|Low)\b/g, 'New $1/$2 $3') : undefined, cached: true }));
}
liqState.rows = liqCachedRows(feedCache.read('wickbreaker-liquidations-v1'));
if (liqTopAssets.size) liqState.rows = liqState.rows.filter((row) => liqIsTop(row.coin));
liqState.rows.forEach((row) => liqState.seen.add(liqKey(row)));
// Another tab or window saved newer liquidations: merge them in without a refresh.
function liqSyncFromCache() {
  let changed = false;
  for (const row of liqCachedRows(feedCache.read('wickbreaker-liquidations-v1'))) {
    if (!liqIsTop(row.coin)) continue;
    const key = liqKey(row), known = liqState.rows.find((item) => liqKey(item) === key);
    if (known) {
      if (row.keyLevel && !known.keyLevel) { known.keyLevel = row.keyLevel; changed = true; }
      if (Number.isFinite(row.rsi) && !Number.isFinite(known.rsi)) { known.rsi = row.rsi; changed = true; }
      continue;
    }
    liqState.seen.add(key);
    liqState.rows.push(row);
    changed = true;
  }
  if (!changed) return;
  liqState.rows = liqLimitRows(liqState.rows);
  liqRender();
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('storage', (event) => { if (event.key === 'wickbreaker-liquidations-v1') liqSyncFromCache(); });
}
if (typeof IntersectionObserver !== 'undefined') {
  let panelWasVisible = false;
  const panelObserver = new IntersectionObserver((entries) => {
    const entry = entries[0];
    if (!entry || document.visibilityState === 'hidden') return;
    if (!entry.isIntersecting) { panelWasVisible = false; return; }
    if (panelWasVisible) return;
    panelWasVisible = true;
    liqReconnectAll(15000);
    liqSyncFromCache();
    liqRender();
  }, { threshold: 0.01 });
  const panel = liqDom('.liquidation-panel');
  if (panel) panelObserver.observe(panel);
}
// Returning to a backgrounded tab (common on mobile): replace silent sockets and pull anything another tab saved.
let liqHiddenAt = 0;
let liqResumeTimer;
document.addEventListener('visibilitychange', () => {
  clearTimeout(liqResumeTimer);
  if (document.visibilityState !== 'visible') { liqSuspended = true; liqHiddenAt = Date.now(); return; }
  const maxSilentMs = liqHiddenAt && Date.now() - liqHiddenAt > 15000 ? -1 : 15000;
  liqHiddenAt = 0;
  liqResumeTimer = setTimeout(() => {
    if (document.visibilityState !== 'visible') return;
    liqReconnectAll(maxSilentMs);
    liqSuspended = false;
    liqSyncFromCache();
  }, 250);
});
setInterval(() => { if (document.visibilityState !== 'hidden') liqReconnectAll(60000); }, 15000);
setInterval(() => { if (document.visibilityState !== 'hidden') liqRender(); }, 10000);
document.querySelectorAll('.liq-filter').forEach((button) => button.addEventListener('click', () => {
  liqState.filter = button.dataset.exchange;
  document.querySelectorAll('.liq-filter').forEach((item) => {
    item.classList.toggle('active', item === button);
    item.setAttribute('aria-pressed', String(item === button));
  });
  liqRender();
}));
liqRender();
startHyperliquid();
startBybit();
startBitget();
