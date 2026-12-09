'use strict';

const INFO = 'https://api.hyperliquid.xyz/info';
const WS_URL = 'wss://api.hyperliquid.xyz/ws';
const $ = (selector) => document.querySelector(selector);
const state = {
  asset: 'BTC', address: '', mark: 0, levels: {}, oi: 0,
  perpSocket: null, spotSocket: null, spotMarket: null,
  previousPosition: null, lastPositionActivity: Date.now(), positionTimer: null,
  spotTrades: [], seenSpotIds: new Set(), seenQueue: [], spotRetry: 0, perpRetry: 0,
  perpBusy: false, marketGeneration: 0
};

const usd = (n) => Number.isFinite(n) ? `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: n >= 1000 ? 2 : 4 })}` : '—';
const number = (n, digits = 4) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: digits });

async function info(payload) {
  const response = await fetch(INFO, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`Hyperliquid HTTP ${response.status}`);
  return response.json();
}

function setConnection(id, text, isLive) {
  const label = $(id === 'status-dot' ? '#connection' : '#spot-status');
  const dot = $(`#${id}`);
  if (label) label.textContent = text;
  if (dot) dot.classList.toggle('live', Boolean(isLive));
}

function renderMark(value) {
  const mark = Number(value);
  if (!Number.isFinite(mark) || mark <= 0) return;
  state.mark = mark;
  $('#market-price').textContent = usd(mark);
}

function setLevels(candles) {
  const today = Math.floor(Date.now() / 86400000) * 86400000;
  const daily = candles.find((candle) => candle.time === today) || candles.at(-1);
  const weekendCandles = candles.filter((candle) => [0, 6].includes(new Date(candle.time).getUTCDay()));
  let weekend;
  if (weekendCandles.length) {
    const latest = weekendCandles.at(-1);
    const saturday = latest.time - (new Date(latest.time).getUTCDay() === 0 ? 86400000 : 0);
    const pair = weekendCandles.filter((candle) => candle.time >= saturday && candle.time < saturday + 172800000);
    if (pair.length) weekend = {
      high: Math.max(...pair.map((candle) => candle.high)),
      low: Math.min(...pair.map((candle) => candle.low)),
      open: pair.find((candle) => new Date(candle.time).getUTCDay() === 6)?.open ?? pair[0].open
    };
  }
  state.levels = {
    dailyHigh: daily?.high, dailyOpen: daily?.open, dailyLow: daily?.low,
    weekendHigh: weekend?.high, weekendOpen: weekend?.open, weekendLow: weekend?.low
  };
  for (const [id, key] of [
    ['daily-high', 'dailyHigh'], ['daily-open', 'dailyOpen'], ['daily-low', 'dailyLow'],
    ['weekend-high', 'weekendHigh'], ['weekend-open', 'weekendOpen'], ['weekend-low', 'weekendLow']
  ]) $( `#${id}` ).textContent = Number.isFinite(state.levels[key]) ? `${key.includes('High') ? 'Daily High' : ''}`.trim() : '—';
  // Render explicit, numeric labels in the cards (e.g. Daily High @ $47,300).
  const labels = {
    'daily-high': 'Daily High', 'daily-open': 'Daily Open', 'daily-low': 'Daily Low',
    'weekend-high': 'Weekend High', 'weekend-open': 'Weekend Open', 'weekend-low': 'Weekend Low'
  };
  for (const [id, key] of Object.entries({
    'daily-high': 'dailyHigh', 'daily-open': 'dailyOpen', 'daily-low': 'dailyLow',
    'weekend-high': 'weekendHigh', 'weekend-open': 'weekendOpen', 'weekend-low': 'weekendLow'
  })) $(`#${id}`).textContent = Number.isFinite(state.levels[key]) ? `${labels[id]} @ ${usd(state.levels[key])}` : `${labels[id]} @ —`;
  $('#levels-updated').textContent = `UPDATED ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  $('#levels-note').textContent = 'Numeric prices are in USD. Daily and weekend levels are calculated from UTC perpetual candles.';
}

async function loadLevels(generation = state.marketGeneration) {
  try {
    const end = Date.now();
    const rows = await info({ type: 'candleSnapshot', req: { coin: state.asset, interval: '1d', startTime: end - 35 * 86400000, endTime: end } });
    if (generation !== state.marketGeneration) return;
    if (!Array.isArray(rows) || !rows.length) throw new Error('No daily candles returned');
    setLevels(rows.map((candle) => ({ time: Number(candle.t), open: Number(candle.o), high: Number(candle.h), low: Number(candle.l) })));
  } catch (error) {
    if (generation !== state.marketGeneration) return;
    $('#levels-updated').textContent = 'LEVELS UNAVAILABLE';
    $('#levels-note').textContent = `Unable to load numeric key levels: ${error.message}`;
  }
}

async function loadMarketContext(generation = state.marketGeneration) {
  try {
    const [meta, contexts] = await info({ type: 'metaAndAssetCtxs' });
    if (generation !== state.marketGeneration) return;
    const index = meta.universe.findIndex((asset) => asset.name === state.asset);
    if (index < 0) throw new Error('Perpetual market not found');
    const oi = Number(contexts[index]?.openInterest);
    $('#open-interest').textContent = Number.isFinite(oi) ? `${number(oi, 2)} ${state.asset}` : 'Unavailable';
    if (contexts[index]?.markPx) renderMark(contexts[index].markPx);
    $('#market-status').textContent = 'PERPETUAL MARKET DATA LIVE';
  } catch (error) {
    if (generation === state.marketGeneration) $('#market-status').textContent = `MARKET DATA UNAVAILABLE · ${error.message}`;
  }
}

function resetPositionCards() {
  $('#long-size').textContent = '0';
  $('#long-entry').textContent = 'No open long';
  $('#short-size').textContent = '0';
  $('#short-entry').textContent = 'No open short';
}

async function loadPerpPosition(generation = state.marketGeneration) {
  if (!state.address || state.perpBusy) return;
  state.perpBusy = true;
  try {
    const snapshot = await info({ type: 'clearinghouseState', user: state.address });
    if (generation !== state.marketGeneration) return;
    const entries = Array.isArray(snapshot.assetPositions) ? snapshot.assetPositions : [];
    const row = entries.map((entry) => entry.position || entry).find((position) => position.coin === state.asset);
    const size = Number(row?.szi || 0);
    resetPositionCards();
    if (size > 0) {
      $('#long-size').textContent = `${number(size)} ${state.asset}`;
      $('#long-entry').textContent = `Entry price ${row.entryPx ? usd(Number(row.entryPx)) : '—'}`;
      $('#position-state').textContent = 'LONG';
    } else if (size < 0) {
      $('#short-size').textContent = `${number(Math.abs(size))} ${state.asset}`;
      $('#short-entry').textContent = `Entry price ${row.entryPx ? usd(Number(row.entryPx)) : '—'}`;
      $('#position-state').textContent = 'SHORT';
    } else {
      $('#position-state').textContent = 'NO OPEN PERP';
    }
    $('#position-detail').textContent = row && size !== 0 ? `${state.asset} perpetual · read-only snapshot` : `No open ${state.asset} perpetual position on this account.`;
    $('#position-updated').textContent = `UPDATED ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    if (state.previousPosition !== null && size !== state.previousPosition) {
      state.lastPositionActivity = Date.now();
      $('#position-note').textContent = `Position size changed by ${number(size - state.previousPosition)} ${state.asset} since the last snapshot. This is not necessarily a liquidation.`;
      $('#position-state').classList.add('changed');
      setTimeout(() => $('#position-state')?.classList.remove('changed'), 900);
    }
    state.previousPosition = size;
    updateSpotMode();
  } catch (error) {
    if (generation !== state.marketGeneration) return;
    $('#position-updated').textContent = 'POSITION DATA UNAVAILABLE';
    $('#position-state').textContent = 'CHECK ADDRESS';
    $('#position-detail').textContent = error.message;
    $('#position-note').textContent = 'Could not load this address’s public perpetual state. Check the address and retry.';
    updateSpotMode();
  } finally {
    state.perpBusy = false;
  }
}

function watchAddress(value) {
  const address = value.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
    $('#position-note').textContent = 'Enter a valid 42-character 0x public address. This is read-only; no wallet access is requested.';
    return;
  }
  state.address = address;
  state.previousPosition = null;
  state.lastPositionActivity = Date.now();
  resetPositionCards();
  $('#position-state').textContent = 'LOADING';
  $('#position-detail').textContent = 'Fetching public perpetual account state…';
  $('#position-note').textContent = 'Loading perpetual positions only. Spot balances are never requested.';
  loadPerpPosition();
  clearInterval(state.positionTimer);
  state.positionTimer = setInterval(loadPerpPosition, 5000);
  connectUserEvents();
}

function findSpotPair(meta, asset) {
  const tokens = new Map((meta.tokens || []).map((token) => [Number(token.index), String(token.name || '').toUpperCase()]));
  const baseNames = { BTC: ['BTC', 'UBTC', 'WBTC'], ETH: ['ETH', 'UETH', 'WETH'], SOL: ['SOL', 'USOL'] }[asset] || [asset];
  const pairs = (meta.universe || []).map((market) => {
    const names = (market.tokens || []).map((index) => tokens.get(Number(index)) || '');
    return { name: market.name, names };
  }).filter((market) => market.names.some((name) => baseNames.includes(name)) && market.names.some((name) => ['USDC', 'USDT'].includes(name)));
  return pairs.find((pair) => pair.name.includes('USDC')) || pairs[0] || null;
}

function spotTier() {
  const quietSeconds = Math.max(0, (Date.now() - state.lastPositionActivity) / 1000);
  return quietSeconds < 10 ? 10000000 : quietSeconds < 20 ? 1000000 : 100000;
}

function updateSpotMode() {
  const threshold = spotTier();
  $('#spot-threshold').textContent = threshold >= 1000000 ? `$${threshold / 1000000}M+` : '$100K+';
  const mode = state.address ? 'WATCHED PERP QUIET' : 'NO ACCOUNT · SPOT FALLBACK';
  $('#spot-mode').textContent = mode;
  $('#spot-mode').classList.toggle('active', threshold <= 100000);
  $('#fallback-copy').textContent = `Live ${state.asset} Spot executions only. Minimum notional steps down after quiet time: $10M+ → $1M+ → $100K+. Current qualifying floor: ${usd(threshold)}.`;
  const floor = threshold;
  state.spotTrades = state.spotTrades.filter((trade) => trade.notional >= floor);
  renderSpotTrades();
}

function tradeKey(trade) {
  return String(trade.tid ?? trade.matchId ?? trade.hash ?? `${trade.coin}:${trade.side}:${trade.px}:${trade.sz}:${trade.time ?? trade.ts ?? ''}`);
}

function receiveSpotTrades(rows, marketName) {
  if (!Array.isArray(rows) || !state.spotMarket || marketName !== state.spotMarket.name) return;
  const floor = spotTier();
  for (const trade of rows) {
    if (trade.coin !== marketName || !['B', 'A'].includes(trade.side)) continue;
    const px = Number(trade.px), size = Number(trade.sz), notional = px * size;
    if (!(px > 0 && size > 0) || notional < floor) continue;
    const key = tradeKey(trade);
    if (state.seenSpotIds.has(key)) continue;
    state.seenSpotIds.add(key);
    state.seenQueue.push(key);
    if (state.seenQueue.length > 2000) state.seenSpotIds.delete(state.seenQueue.shift());
    state.spotTrades.unshift({ notional, price: px, size, side: trade.side === 'B' ? 'BUY' : 'SELL', coin: marketName, time: Number(trade.time ?? trade.ts) || Date.now() });
  }
  state.spotTrades = state.spotTrades.slice(0, 30);
  renderSpotTrades();
}

function renderSpotTrades() {
  const feed = $('#spot-feed');
  const floor = spotTier();
  const visible = state.spotTrades.filter((trade) => trade.notional >= floor).slice(0, 12);
  if (!visible.length) {
    feed.innerHTML = `<div class="empty-feed"><span class="pulse"></span><span>Listening for ${usd(floor)}+ ${state.asset} Spot prints · ${state.spotMarket ? 'stream connected' : 'finding a Spot pair'}</span></div>`;
    return;
  }
  feed.innerHTML = visible.map((trade) => `<article class="spot-trade ${trade.notional >= 10000000 ? 'tier-10m' : trade.notional >= 1000000 ? 'tier-1m' : 'tier-100k'}"><span class="trade-side ${trade.side.toLowerCase()}">${trade.side}</span><strong>${usd(trade.notional)}</strong><span>${number(trade.size, 5)} ${state.asset}</span><small>${usd(trade.price)} · ${new Date(trade.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</small></article>`).join('');
}

function closeSpotSocket() {
  if (!state.spotSocket) return;
  state.spotSocket.onclose = null;
  state.spotSocket.close();
  state.spotSocket = null;
}

function connectSpot() {
  closeSpotSocket();
  if (!state.spotMarket) return;
  const generation = state.marketGeneration;
  try {
    const socket = new WebSocket(WS_URL);
    state.spotSocket = socket;
    $('#spot-status').textContent = 'CONNECTING';
    socket.onopen = () => {
      if (generation !== state.marketGeneration) return socket.close();
      socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: state.spotMarket.name } }));
      $('#spot-status').textContent = 'SUBSCRIBED';
      $('#spot-dot').classList.add('live');
      state.spotRetry = 0;
      renderSpotTrades();
    };
    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        if (message.channel === 'trades') receiveSpotTrades(message.data, message.data?.[0]?.coin || state.spotMarket?.name);
        if (message.channel === 'subscriptionResponse' && message.data?.subscription?.type === 'trades') $('#spot-status').textContent = 'SUBSCRIBED';
      } catch (error) { console.warn('Could not parse Spot trade message', error); }
    };
    socket.onerror = () => { $('#spot-status').textContent = 'RETRYING'; $('#spot-dot').classList.remove('live'); };
    socket.onclose = () => {
      $('#spot-status').textContent = 'RECONNECTING';
      $('#spot-dot').classList.remove('live');
      const delay = Math.min(30000, 1500 * (2 ** state.spotRetry++));
      setTimeout(() => { if (generation === state.marketGeneration && state.spotSocket === socket) connectSpot(); }, delay);
    };
  } catch (error) {
    $('#spot-status').textContent = 'UNAVAILABLE';
    console.warn('Spot WebSocket connection failed', error);
  }
}

async function discoverSpotMarket(generation = state.marketGeneration) {
  try {
    const result = await info({ type: 'spotMetaAndAssetCtxs' });
    if (generation !== state.marketGeneration) return;
    const meta = Array.isArray(result) ? result[0] : result;
    const pair = findSpotPair(meta, state.asset);
    if (!pair) throw new Error(`No stablecoin-quoted ${state.asset} Spot pair in Hyperliquid metadata`);
    state.spotMarket = pair;
    $('#spot-market-label').textContent = pair.name;
    $('#spot-status').textContent = 'PAIR FOUND';
    connectSpot();
    updateSpotMode();
  } catch (error) {
    if (generation !== state.marketGeneration) return;
    state.spotMarket = null;
    $('#spot-market-label').textContent = 'PAIR UNAVAILABLE';
    $('#spot-status').textContent = 'NO SPOT PAIR';
    $('#spot-dot').classList.remove('live');
    $('#spot-feed').innerHTML = `<div class="empty-feed"><span>${error.message}. No simulated trades are shown.</span></div>`;
  }
}

function connectPerp() {
  if (state.perpSocket) { state.perpSocket.onclose = null; state.perpSocket.close(); }
  const generation = state.marketGeneration;
  try {
    const socket = new WebSocket(WS_URL);
    state.perpSocket = socket;
    socket.onopen = () => {
      if (generation !== state.marketGeneration) return socket.close();
      socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
      setConnection('status-dot', 'LIVE', true);
      state.perpRetry = 0;
    };
    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        const liveMark = message.channel === 'allMids' && message.data?.mids?.[state.asset];
        if (liveMark) renderMark(Number(liveMark));
      } catch { /* Ignore malformed stream messages. */ }
    };
    socket.onerror = () => setConnection('status-dot', 'RECONNECTING', false);
    socket.onclose = () => {
      setConnection('status-dot', 'RECONNECTING', false);
      const delay = Math.min(30000, 1000 * (2 ** state.perpRetry++));
      setTimeout(() => { if (generation === state.marketGeneration && state.perpSocket === socket) connectPerp(); }, delay);
    };
  } catch { setConnection('status-dot', 'OFFLINE', false); }
}

function connectUserEvents() {
  // User-scoped only. This never implies a market-wide liquidation feed.
  if (!state.address || !state.perpSocket || state.perpSocket.readyState !== WebSocket.OPEN) return;
  state.perpSocket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'userEvents', user: state.address } }));
}

function changeAsset(asset) {
  state.asset = asset;
  state.marketGeneration++;
  state.previousPosition = null;
  state.spotTrades = [];
  state.spotMarket = null;
  state.seenSpotIds.clear(); state.seenQueue = [];
  state.lastPositionActivity = Date.now();
  for (const button of document.querySelectorAll('.asset')) {
    const active = button.dataset.asset === asset;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  for (const id of ['long-coin', 'short-coin']) $(`#${id}`).textContent = asset;
  $('#open-interest').textContent = '—';
  $('#market-price').textContent = '—';
  $('#position-state').textContent = state.address ? 'UPDATING' : 'ADDRESS REQUIRED';
  resetPositionCards(); renderSpotTrades(); updateSpotMode();
  connectPerp();
  loadLevels(); loadMarketContext(); discoverSpotMarket();
  if (state.address) loadPerpPosition();
}

document.querySelectorAll('.asset').forEach((button) => button.addEventListener('click', () => changeAsset(button.dataset.asset)));
$('#watch-form').addEventListener('submit', (event) => { event.preventDefault(); watchAddress($('#address-input').value); });

setInterval(() => {
  if (state.address) loadPerpPosition();
  updateSpotMode();
}, 5000);
setInterval(() => { loadLevels(); loadMarketContext(); }, 300000);

connectPerp();
loadLevels();
loadMarketContext();
discoverSpotMarket();
updateSpotMode();
