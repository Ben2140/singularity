'use strict';

const LIQ_MIN_NOTIONAL = 10000;
const LIQ_LIMIT = 60;
const LIQ_HL_MARKETS = 100;
const LIQ_AGG_MS = 5000;
const LIQ_BYBIT_SYMBOLS = 150;
const LIQ_IMMINENT_PCT = 0.5;
const LIQ_SHARED_CACHE = 'https://raw.githubusercontent.com/Ben2140/singularity/liquidation-cache/liquidations-cache.json';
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
const LIQ_EXCHANGES = {
  Hyperliquid: { label: 'HyperLiquid', url: (coin) => `https://app.hyperliquid.xyz/trade/${encodeURIComponent(coin)}`, referral: '' },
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

function liqRender() {
  const visible = liqState.rows.filter((row) => liqState.filter === 'all' || row.exchange === liqState.filter);
  const list = liqDom('#liquidation-list');
  if (!visible.length) {
    const empty = document.createElement('p');
    empty.className = 'live-empty';
    empty.textContent = `No liquidations of $${LIQ_MIN_NOTIONAL.toLocaleString('en-US')} or more seen yet${liqState.filter === 'all' ? '' : ` on ${liqState.filter}`}. Listening…`;
    list.replaceChildren(empty);
  } else {
    list.replaceChildren(...visible.map(liqRow));
  }
  liqDom('#liquidation-count').textContent = String(visible.length).padStart(2, '0');
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(liqFitRows);
  const live = Object.values(liqState.status).filter((value) => value.startsWith('LIVE')).length;
  liqDom('#flow-state').textContent = live ? `${live}/3 LIVE` : Object.values(liqState.status).every((value) => value === 'WAITING' || value === 'CONNECTING') ? 'CONNECTING' : 'UNAVAILABLE';
  liqDom('#liquidation-status').textContent = `${Object.entries(liqState.status).map(([name, value]) => `${name} ${value}${liqState.counts[name] ? ` · ${liqState.counts[name]} seen` : ''}`).join(' · ')}.${liqState.note ? ` ${liqState.note}` : ''}`;
}
function liqFitRows() {
  const list = liqDom('#liquidation-list');
  const rows = [...list.querySelectorAll('.liq-row')];
  rows.forEach((row) => { row.hidden = false; });
  const bottom = list.getBoundingClientRect().bottom;
  let shown = 0, full = false;
  for (const row of rows) {
    if (full || row.getBoundingClientRect().bottom > bottom + 0.5) {
      row.hidden = true;
      full = true;
    } else shown++;
  }
  liqDom('#liquidation-count').textContent = String(shown).padStart(2, '0');
}
function liqAmount(value) {
  const compact = (number, suffix) => `$${Number(number.toFixed(2)).toString()}${suffix}`;
  if (value >= 1e9) return compact(value / 1e9, 'B');
  if (value >= 1e6) return compact(value / 1e6, 'M');
  if (value >= 1e3) return compact(value / 1e3, 'K');
  return compact(value, '');
}
function liqPrice(value, digits = 2) {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: value >= 1 ? digits : 6 })}`;
}
// Referral codes are appended here once configured per exchange.
function liqLink(row) {
  const exchange = LIQ_EXCHANGES[row.exchange];
  const url = new URL(exchange.url(row.coin, row.symbol));
  if (exchange.referral) new URLSearchParams(exchange.referral).forEach((value, key) => url.searchParams.set(key, value));
  return url.href;
}
function liqRow(row) {
  const article = document.createElement('article');
  article.className = `liq-row ${row.side === 'LONG' ? 'long' : 'short'}${row.imminent ? ' imminent' : ''}`;
  const line = document.createElement('p');
  const link = document.createElement('a');
  link.href = liqLink(row);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = LIQ_EXCHANGES[row.exchange].label;
  const side = row.side === 'LONG' ? 'Long' : 'Short';
  const dot = row.side === 'LONG' ? '🔴' : '🟢';
  const message = row.imminent
    ? `⚠️ ${dot} #${row.coin} Imminent ${side} Liquidation: ${liqAmount(row.notional)} @ ${Number(row.distance.toFixed(2))}% away (liq: ${liqPrice(row.liquidationPrice, 4)})`
    : `${dot} #${row.coin} Liquidated ${side}: ${liqAmount(row.notional)} at ${liqPrice(row.price)}`;
  if (liqState.filter === 'all') line.append(message, row.imminent ? ' ' : ' on ', link);
  else {
    link.textContent = message;
    line.append(link);
  }
  const time = document.createElement('time');
  time.dateTime = new Date(row.time).toISOString();
  time.textContent = row.cached
    ? `Cached · ${new Date(row.time).toLocaleString()}`
    : new Date(row.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  article.append(line, time);
  return article;
}
function liqKey(event) {
  return event.imminent ? `imminent:${event.user}:${event.symbol}:${Math.floor(event.time / 300000)}` : `${event.exchange}:${event.symbol}:${event.side}:${event.price}:${Math.round(event.notional)}:${event.time}`;
}
function addLiquidation(event) {
  if (!event || !(event.notional >= LIQ_MIN_NOTIONAL) || Date.now() - event.time > 5 * 60000) return;
  const key = liqKey(event);
  if (liqState.seen.has(key)) return;
  liqState.seen.add(key);
  if (liqState.seen.size > 2000) liqState.seen.delete(liqState.seen.values().next().value);
  liqState.rows.push(event);
  liqState.rows.sort((a, b) => b.time - a.time);
  liqState.rows.length = Math.min(liqState.rows.length, LIQ_LIMIT);
  feedCache.write('wickbreaker-liquidations-v1', liqState.rows.filter((row) => !row.imminent).map(({ exchange, symbol, coin, side, price, notional, time }) =>
    ({ exchange, symbol, coin, side, price, notional, time })));
  liqRender();
}
function liqSetStatus(name, value) {
  liqState.status[name] = value;
  liqRender();
}

// Reconnecting WebSocket with exponential backoff; `setup` runs on every open and may return a heartbeat message.
function liqSocket(name, { url, onOpen, onMessage, heartbeat, heartbeatMs = 20000, isPong, onError }) {
  let retries = 0;
  function connect() {
    liqSetStatus(name, 'CONNECTING');
    let timer, socket;
    const retry = () => {
      clearInterval(timer);
      liqSetStatus(name, liqState.closeCode[name] ? `RETRYING (code ${liqState.closeCode[name]})` : 'RETRYING');
      setTimeout(connect, Math.min(30000, 1000 * 2 ** retries++));
    };
    try {
      socket = new WebSocket(typeof url === 'function' ? url(retries) : url);
    } catch (error) {
      console.warn(`${name} liquidation feed unavailable`, error);
      retry();
      return;
    }
    socket.addEventListener('open', () => {
      retries = 0;
      onOpen(socket);
      if (heartbeat) timer = setInterval(() => { if (socket.readyState === 1) socket.send(heartbeat); }, heartbeatMs);
    });
    socket.addEventListener('message', (message) => {
      if (isPong?.(message.data)) return;
      let payload;
      try { payload = JSON.parse(message.data); } catch (error) { return; }
      if (payload.event === 'error' || (payload.op === 'subscribe' && payload.success === false)) {
        if (onError?.(payload, socket)) return;
        liqSetStatus(name, 'SUBSCRIPTION FAILED');
        console.warn(`${name} liquidation subscription failed`, payload);
        return;
      }
      onMessage(payload, socket);
    });
    socket.addEventListener('close', (event) => { liqState.closeCode[name] = event?.code; retry(); });
  }
  connect();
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
  const queue = new Map(), snapshots = new Map(), marks = new Map(), alerted = new Map();
  let busy = false;
  const dexOf = (coin) => (String(coin).includes(':') ? String(coin).split(':')[0] : '');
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
    for (const key of snapshots.keys()) if (dexOf(coin) === key.split('|')[1]) check(key);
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
      snapshots.set(key, { user, positions, time: now() });
      if (snapshots.size > 300) snapshots.delete(snapshots.keys().next().value);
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
  setInterval(() => classifier.tick(), 500);
  const scanner = createImminentScanner({
    fetchState: (user, dex) => liqHyperliquidInfo(dex ? { type: 'clearinghouseState', user, dex } : { type: 'clearinghouseState', user }),
    onAlert: (alert) => addLiquidation({ ...alert, exchange: 'Hyperliquid', imminent: true })
  });
  setInterval(() => scanner.tick(), 1000);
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

function mergeCachedLiquidations(cachedLiquidations) {
  if (!Array.isArray(cachedLiquidations)) return;
  const cached = cachedLiquidations.filter((row) => row && Object.hasOwn(LIQ_EXCHANGES, row.exchange)
    && typeof row.symbol === 'string' && typeof row.coin === 'string' && ['LONG', 'SHORT'].includes(row.side)
    && Number.isFinite(row.price) && row.price > 0 && Number.isFinite(row.notional) && row.notional >= LIQ_MIN_NOTIONAL
    && Number.isFinite(row.time) && row.time > 0 && row.time <= Date.now() + 60000 && !row.imminent)
    .map((row) => ({ ...row, cached: true }));
  const keys = new Set(liqState.rows.map(liqKey));
  for (const row of cached) {
    const key = liqKey(row);
    if (!keys.has(key)) {
      keys.add(key);
      liqState.rows.push(row);
      liqState.seen.add(key);
    }
  }
  liqState.rows.sort((a, b) => b.time - a.time);
  liqState.rows.length = Math.min(liqState.rows.length, LIQ_LIMIT);
}
async function loadSharedLiquidations() {
  try {
    const response = await fetch(`${LIQ_SHARED_CACHE}?t=${Math.floor(Date.now() / 60000)}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Shared cache request failed (${response.status})`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Invalid shared cache');
    mergeCachedLiquidations(rows);
    feedCache.write('wickbreaker-liquidations-v1', liqState.rows.filter((row) => !row.imminent));
    liqRender();
  } catch (error) {
    console.warn('Shared liquidation cache unavailable', error);
  }
}
mergeCachedLiquidations(feedCache.read('wickbreaker-liquidations-v1'));
document.querySelectorAll('.liq-filter').forEach((button) => button.addEventListener('click', () => {
  liqState.filter = button.dataset.exchange;
  document.querySelectorAll('.liq-filter').forEach((item) => {
    item.classList.toggle('active', item === button);
    item.setAttribute('aria-pressed', String(item === button));
  });
  liqRender();
}));
liqRender();
if (typeof ResizeObserver === 'function') new ResizeObserver(liqFitRows).observe(liqDom('#liquidation-list'));
if (!globalThis.LIQUIDATION_COLLECTOR) loadSharedLiquidations();
startHyperliquid();
startBybit();
startBitget();
