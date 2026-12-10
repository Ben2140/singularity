'use strict';

const HL_INFO = 'https://api.hyperliquid.xyz/info';
const BINANCE_API = 'https://fapi.binance.com';
const CANDLE_MS = 15 * 60 * 1000;
const SCAN_LIMIT = 50;
const DISPLAY_LIMIT = 25;
const REFRESH_MS = 60000;
const $ = selector => document.querySelector(selector);
const sources = {
  Hyperliquid: { records: [], status: 'WAITING', scanned: 0, total: 0 },
  Binance: { records: [], status: 'WAITING', scanned: 0, total: 0 }
};
let refreshing = false;

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function price(value) {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: value >= 1 ? 2 : 4, maximumFractionDigits: value >= 1 ? 2 : 6 })}`;
}
function candleStart() {
  return Math.floor(Date.now() / CANDLE_MS) * CANDLE_MS;
}
function tradeCount(value) {
  if (value === null || value === '' || value === undefined) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}
async function getJSON(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
function hlInfo(body) {
  return getJSON(HL_INFO, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
async function scanCandidates(candidates, load) {
  let cursor = 0;
  const records = [];
  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
    while (cursor < candidates.length) {
      const candidate = candidates[cursor++];
      try {
        const record = await load(candidate);
        if (record) records.push(record);
      } catch (error) {
        console.warn(`Could not load ${candidate.symbol} trades`, error);
      }
    }
  }));
  return records;
}
async function loadHyperliquid() {
  const response = await hlInfo({ type: 'metaAndAssetCtxs' });
  if (!Array.isArray(response?.[0]?.universe) || !Array.isArray(response[1])) throw new Error('Unexpected market response');
  const candidates = response[0].universe.map((asset, index) => {
    const context = response[1][index] || {};
    return { symbol: asset.name, coin: asset.name, price: Number(context.markPx), volume: Number(context.dayNtlVlm) };
  }).filter(item => typeof item.symbol === 'string' && Number.isFinite(item.price) && item.price > 0 && Number.isFinite(item.volume) && item.volume >= 0)
    .sort((a, b) => b.volume - a.volume).slice(0, SCAN_LIMIT);
  if (!candidates.length) throw new Error('No eligible perpetual markets');
  const records = await scanCandidates(candidates, async market => {
    const now = Date.now(), start = Math.floor(now / CANDLE_MS) * CANDLE_MS;
    const candles = await hlInfo({ type: 'candleSnapshot', req: { coin: market.coin, interval: '15m', startTime: start, endTime: now } });
    if (!Array.isArray(candles)) throw new Error('Unexpected candle response');
    const candle = candles.find(item => Number(item.t) === start);
    const count = tradeCount(candle?.n);
    return count === null ? null : { ...market, count, candle: start };
  });
  return { records, total: candidates.length };
}
async function loadBinance() {
  const [info, tickers] = await Promise.all([
    getJSON(`${BINANCE_API}/fapi/v1/exchangeInfo`),
    getJSON(`${BINANCE_API}/fapi/v1/ticker/24hr`)
  ]);
  if (!Array.isArray(info?.symbols) || !Array.isArray(tickers)) throw new Error('Unexpected market response');
  const eligible = new Map(info.symbols.filter(item => item.contractType === 'PERPETUAL' && item.status === 'TRADING'
    && item.quoteAsset === 'USDT' && item.marginAsset === 'USDT'
    && typeof item.baseAsset === 'string' && item.symbol === `${item.baseAsset}USDT`)
    .map(item => [item.symbol, item.baseAsset]));
  const candidates = tickers.filter(item => eligible.has(item.symbol) && Number.isFinite(Number(item.lastPrice))
    && Number(item.lastPrice) > 0 && Number.isFinite(Number(item.quoteVolume)) && Number(item.quoteVolume) >= 0)
    .map(item => ({ symbol: item.symbol, coin: eligible.get(item.symbol), price: Number(item.lastPrice), volume: Number(item.quoteVolume) }))
    .sort((a, b) => b.volume - a.volume).slice(0, SCAN_LIMIT);
  if (!candidates.length) throw new Error('No eligible perpetual markets');
  const records = await scanCandidates(candidates, async market => {
    const start = candleStart();
    const candles = await getJSON(`${BINANCE_API}/fapi/v1/klines?symbol=${encodeURIComponent(market.symbol)}&interval=15m&limit=1`);
    if (!Array.isArray(candles)) throw new Error('Unexpected candle response');
    const candle = candles.find(item => Array.isArray(item) && Number(item[0]) === start);
    const count = tradeCount(candle?.[8]);
    return count === null ? null : { ...market, count, candle: start };
  });
  return { records, total: candidates.length };
}
function renderMarkets() {
  const start = candleStart(), combined = new Map();
  for (const [source, state] of Object.entries(sources)) {
    for (const record of state.records) {
      if (record.candle !== start) continue;
      if (!combined.has(record.coin)) combined.set(record.coin, { coin: record.coin });
      combined.get(record.coin)[source] = record;
    }
  }
  const all = [...combined.values()].map(item => ({ ...item, count: (item.Hyperliquid?.count ?? 0) + (item.Binance?.count ?? 0) }))
    .sort((a, b) => b.count - a.count || a.coin.localeCompare(b.coin));
  const query = $('#search').value.trim().toLowerCase();
  const visible = all.filter(item => item.coin.toLowerCase().includes(query)).slice(0, DISPLAY_LIMIT);
  $('#ticker-rows').innerHTML = visible.map((item, index) => {
    const preferred = item.Hyperliquid || item.Binance;
    const breakdown = [item.Hyperliquid && `HL ${item.Hyperliquid.count.toLocaleString('en-US')}`,
      item.Binance && `BIN ${item.Binance.count.toLocaleString('en-US')}`].filter(Boolean).join(' + ');
    return `<tr><td class="rank">${String(index + 1).padStart(2, '0')}</td><td><b class="symb">${escapeHTML(item.coin)}</b><small class="company">PERP</small></td><td class="right mono price-cell">${price(preferred.price)}<small class="exchange-detail">${item.Hyperliquid ? 'HL MARK' : 'BIN LAST'}</small></td><td class="right mono ticks-cell">${item.count.toLocaleString('en-US')}<small class="exchange-detail">${breakdown}</small></td></tr>`;
  }).join('');
  $('#empty').hidden = visible.length > 0 || all.length === 0;
  $('#market-loading').hidden = all.length > 0;
  $('#market-loading').textContent = refreshing ? 'Loading exchange candles…' : 'No current candle counts available. Retrying…';
  $('#market-count').textContent = `${all.length} ASSETS WITH COUNTS`;
  const details = Object.entries(sources).map(([name, value]) => `${name}: ${value.status}${value.total ? ` ${value.scanned}/${value.total} scanned` : ''}`).join(' · ');
  $('#market-status').textContent = `${details}. Counts cover available sampled markets only; missing exchanges are not included.`;
  const ready = Object.values(sources).some(value => value.records.some(record => record.candle === start));
  $('#connection-state').textContent = ready ? 'DATA AVAILABLE' : refreshing ? 'LOADING' : 'UNAVAILABLE';
  $('#market-live-dot').classList.toggle('live', ready);
}
async function refreshMarkets() {
  if (refreshing) return;
  refreshing = true;
  renderMarkets();
  await Promise.all(Object.entries({ Hyperliquid: loadHyperliquid, Binance: loadBinance }).map(async ([name, load]) => {
    try {
      const { records, total } = await load();
      const current = records.filter(record => record.candle === candleStart());
      sources[name] = { records: current, total, scanned: current.length, status: current.length === total ? 'OK' : current.length ? 'PARTIAL' : 'UNAVAILABLE' };
    } catch (error) {
      console.warn(`${name} market data unavailable`, error);
      sources[name] = { records: [], total: 0, scanned: 0, status: 'UNAVAILABLE' };
    }
    renderMarkets();
  }));
  refreshing = false;
  $('#market-updated').textContent = `UPDATED ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }).format(new Date())} UTC`;
  renderMarkets();
}
$('#search').addEventListener('input', renderMarkets);
document.addEventListener('keydown', event => {
  if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); $('#search').focus(); }
  if (event.key === 'Escape' && document.activeElement === $('#search')) { $('#search').value = ''; renderMarkets(); $('#search').blur(); }
});
function updateClock() {
  $('#clock').textContent = `${new Intl.DateTimeFormat('en', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date())} UTC`;
}
updateClock();
refreshMarkets();
setInterval(updateClock, 1000);
setInterval(renderMarkets, 15000);
setInterval(refreshMarkets, REFRESH_MS);
