'use strict';

const LIQ_MIN_NOTIONAL = 10000;
const LIQ_LIMIT = 60;
const LIQ_HL_MARKETS = 40;
const LIQ_BYBIT_SYMBOLS = 150;
const LIQ_HL_INFO = 'https://api.hyperliquid.xyz/info';
const liqDom = (selector) => document.querySelector(selector);
const liqState = {
  rows: [],
  filter: 'all',
  seen: new Set(),
  status: { Hyperliquid: 'WAITING', Bybit: 'WAITING', Bitget: 'WAITING' },
  note: ''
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
  const live = Object.values(liqState.status).filter((value) => value.startsWith('LIVE')).length;
  liqDom('#flow-state').textContent = live ? `${live}/3 LIVE` : Object.values(liqState.status).every((value) => value === 'WAITING' || value === 'CONNECTING') ? 'CONNECTING' : 'UNAVAILABLE';
  liqDom('#liquidation-status').textContent = `${Object.entries(liqState.status).map(([name, value]) => `${name} ${value}`).join(' · ')}.${liqState.note ? ` ${liqState.note}` : ''}`;
}
function liqAmount(value) {
  const compact = (number, suffix) => `$${Number(number.toFixed(2)).toString()}${suffix}`;
  if (value >= 1e9) return compact(value / 1e9, 'B');
  if (value >= 1e6) return compact(value / 1e6, 'M');
  if (value >= 1e3) return compact(value / 1e3, 'K');
  return compact(value, '');
}
function liqPrice(value) {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: value >= 1 ? 2 : 6 })}`;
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
  article.className = `liq-row ${row.side === 'LONG' ? 'long' : 'short'}`;
  const line = document.createElement('p');
  const link = document.createElement('a');
  link.href = liqLink(row);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = LIQ_EXCHANGES[row.exchange].label;
  const side = row.side === 'LONG' ? 'Long' : 'Short';
  line.append(`${row.side === 'LONG' ? '🔴' : '🟢'} #${row.coin} Liquidated ${side}: ${liqAmount(row.notional)} at ${liqPrice(row.price)} on `, link);
  const time = document.createElement('time');
  time.dateTime = new Date(row.time).toISOString();
  time.textContent = new Date(row.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  article.append(line, time);
  return article;
}
function addLiquidation(event) {
  if (!event || !(event.notional >= LIQ_MIN_NOTIONAL) || Date.now() - event.time > 5 * 60000) return;
  const key = `${event.exchange}:${event.symbol}:${event.side}:${event.price}:${Math.round(event.notional)}:${event.time}`;
  if (liqState.seen.has(key)) return;
  liqState.seen.add(key);
  if (liqState.seen.size > 2000) liqState.seen.delete(liqState.seen.values().next().value);
  liqState.rows.push(event);
  liqState.rows.sort((a, b) => b.time - a.time);
  liqState.rows.length = Math.min(liqState.rows.length, LIQ_LIMIT);
  liqRender();
}
function liqSetStatus(name, value) {
  liqState.status[name] = value;
  liqRender();
}

// Reconnecting WebSocket with exponential backoff; `setup` runs on every open and may return a heartbeat message.
function liqSocket(name, { url, onOpen, onMessage, heartbeat, heartbeatMs = 25000, isPong }) {
  let retries = 0;
  function connect() {
    liqSetStatus(name, 'CONNECTING');
    let timer, socket;
    const retry = () => {
      clearInterval(timer);
      liqSetStatus(name, 'RETRYING');
      setTimeout(connect, Math.min(30000, 1000 * 2 ** retries++));
    };
    try {
      socket = new WebSocket(url);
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
        liqSetStatus(name, 'SUBSCRIPTION FAILED');
        console.warn(`${name} liquidation subscription failed`, payload);
        return;
      }
      onMessage(payload, socket);
    });
    socket.addEventListener('close', retry);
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
async function startHyperliquid() {
  let coins;
  for (let delay = 5000; ; delay = Math.min(60000, delay * 2)) {
    try { coins = await discoverHyperliquidMarkets(); break; } catch (error) {
      console.warn('Hyperliquid markets unavailable', error);
      liqSetStatus('Hyperliquid', 'UNAVAILABLE');
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  const classifier = createEventClassifier({
    minNotional: LIQ_MIN_NOTIONAL,
    fetchFills: (user, time) => liqHyperliquidInfo({ type: 'userFillsByTime', user, startTime: Math.max(0, time - 5000) }),
    onStatus: (text) => { liqState.note = text; liqRender(); },
    onEvent: (event) => {
      if (event.kind === 'LIQUIDATION') addLiquidation({ exchange: 'Hyperliquid', symbol: event.coin, coin: liqCoin(event.coin), side: event.side, price: event.price, notional: event.notional, time: event.time });
    }
  });
  classifier.reset();
  setInterval(() => classifier.tick(), 500);
  const seenTrades = new Set();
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
        classifier.add({ tid: trade.tid, coin: trade.coin, side: trade.side, price, notional: price * size, time, users: trade.users });
      }
    }
  });
}
async function startBybit() {
  let symbols;
  for (let delay = 5000; ; delay = Math.min(60000, delay * 2)) {
    try {
      const response = await liqJSON('https://api.bybit.com/v5/market/tickers?category=linear');
      if (response?.retCode !== 0 || !Array.isArray(response.result?.list)) throw new Error('Unexpected ticker response');
      symbols = response.result.list.filter((item) => /USDT$/.test(item.symbol) && liqNumber(item.turnover24h) > 0)
        .sort((a, b) => liqNumber(b.turnover24h) - liqNumber(a.turnover24h)).slice(0, LIQ_BYBIT_SYMBOLS).map((item) => item.symbol);
      if (!symbols.length) throw new Error('No eligible symbols');
      break;
    } catch (error) {
      console.warn('Bybit symbols unavailable', error);
      liqSetStatus('Bybit', 'UNAVAILABLE');
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  liqSocket('Bybit', {
    url: 'wss://stream.bybit.com/v5/public/linear',
    heartbeat: JSON.stringify({ op: 'ping' }),
    onOpen: (socket) => {
      // Bybit accepts at most 10 topics per subscribe request.
      for (let i = 0; i < symbols.length; i += 10) {
        socket.send(JSON.stringify({ op: 'subscribe', args: symbols.slice(i, i + 10).map((symbol) => `allLiquidation.${symbol}`) }));
      }
      liqSetStatus('Bybit', `LIVE (${symbols.length} symbols)`);
    },
    onMessage: (payload) => parseBybitLiquidations(payload).forEach(addLiquidation)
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
    onMessage: (payload) => parseBitgetLiquidations(payload).forEach(addLiquidation)
  });
}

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
