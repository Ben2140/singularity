const HL_INFO = 'https://api.hyperliquid.xyz/info';
const HL_WS = 'wss://api.hyperliquid.xyz/ws';
const CANDLES_TO_SCAN = 50;
const TOP_LIMIT = 10;
const CANDLE_REFRESH_MS = 60000;
const $ = (selector) => document.querySelector(selector);
let markets = [];
let marketSocket;
let socketRetry = 0;
let snapshotBusy = false;
let candlesBusy = false;

function setConnectionStatus(status) {
  $('#connection-state').textContent = status;
  $('#market-live-dot').classList.toggle('live', status === 'LIVE');
}
function safeNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
function price(value) {
  const amount = safeNumber(value);
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: amount >= 1 ? 2 : 4, maximumFractionDigits: amount >= 1 ? 2 : 6 })}`;
}
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
async function postInfo(payload) {
  const response = await fetch(HL_INFO, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Hyperliquid returned HTTP ${response.status}`);
  return response.json();
}
function renderMarkets() {
  const query = $('#search').value.trim().toLowerCase();
  const ranked = [...markets].filter((market) => Number.isFinite(market.trades15m)).sort((a, b) => b.trades15m - a.trades15m);
  const visible = ranked.filter((market) => market.coin.toLowerCase().includes(query)).slice(0, TOP_LIMIT);
  $('#ticker-rows').innerHTML = visible.map((market, index) => `<tr><td class="rank">${String(index + 1).padStart(2, '0')}</td><td><b class="symb">${escapeHTML(market.coin)}</b><small class="company">PERP</small></td><td class="right mono price-cell">${price(market.mark)}</td><td class="right mono ticks-cell">${market.trades15m.toLocaleString('en-US')}</td></tr>`).join('');
  $('#empty').hidden = visible.length > 0 || ranked.length === 0;
  $('#market-loading').hidden = ranked.length > 0;
  $('#market-count').textContent = `${ranked.length} PAIRS SCANNED`;
}
async function refreshCandles() {
  if (candlesBusy || !markets.length) return;
  candlesBusy = true;
  try {
    const candidates = [...markets].sort((a, b) => b.volume - a.volume).slice(0, CANDLES_TO_SCAN);
    const endTime = Date.now();
    const startTime = endTime - 30 * 60 * 1000;
    let cursor = 0;
    const workers = Array.from({ length: 4 }, async () => {
      while (cursor < candidates.length) {
        const market = candidates[cursor++];
        try {
          const candles = await postInfo({ type: 'candleSnapshot', req: { coin: market.coin, interval: '15m', startTime, endTime } });
          if (!Array.isArray(candles) || !candles.length) continue;
          const candle = candles[candles.length - 1];
          const open = safeNumber(candle.o);
          const close = safeNumber(candle.c);
          if (open <= 0 || !Number.isFinite(Number(candle.n))) continue;
          market.candleOpen = open;
          market.trades15m = Math.max(0, Math.trunc(safeNumber(candle.n)));
          market.candleTime = safeNumber(candle.t);
          if (!market.mark && close > 0) market.mark = close;
        } catch (error) {
          console.warn(`Could not load 15-minute trade count for ${market.coin}`, error);
        }
      }
    });
    await Promise.all(workers);
    renderMarkets();
    $('#market-updated').textContent = `UPDATED ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }).format(new Date())} UTC`;
    const scanned = candidates.filter((market) => Number.isFinite(market.trades15m)).length;
    $('#market-status').textContent = scanned ? `Showing top 10 of ${scanned} scanned Hyperliquid perpetuals · latest 15m candle` : '15-minute trade counts unavailable';
  } finally {
    candlesBusy = false;
  }
}
async function refreshMarkets() {
  if (snapshotBusy) return;
  snapshotBusy = true;
  try {
    const response = await postInfo({ type: 'metaAndAssetCtxs' });
    const meta = response[0];
    const contexts = response[1];
    if (!Array.isArray(meta?.universe) || !Array.isArray(contexts)) throw new Error('Unexpected market response.');
    const previous = new Map(markets.map((market) => [market.coin, market]));
    markets = meta.universe.map((asset, index) => {
      const context = contexts[index] || {};
      const old = previous.get(asset.name);
      return {
        coin: asset.name,
        mark: safeNumber(context.markPx || context.midPx || old?.mark),
        volume: safeNumber(context.dayNtlVlm),
        trades15m: old?.trades15m ?? Number.NaN
      };
    }).filter((market) => market.mark > 0);
    setConnectionStatus('LIVE');
    $('#market-status').textContent = 'Loading 15-minute trade counts…';
    renderMarkets();
    await refreshCandles();
  } catch (error) {
    setConnectionStatus('RETRYING');
    $('#market-status').textContent = `Market data unavailable: ${error.message}`;
    $('#market-loading').textContent = 'Could not load Hyperliquid market data. Retrying…';
  } finally {
    snapshotBusy = false;
  }
}
function updateLivePrices(mids) {
  markets.forEach((market) => {
    const mark = safeNumber(mids[market.coin]);
    if (mark > 0) market.mark = mark;
  });
  renderMarkets();
}
function connectMarketStream() {
  marketSocket = new WebSocket(HL_WS);
  marketSocket.addEventListener('open', () => {
    socketRetry = 0;
    setConnectionStatus('LIVE');
    marketSocket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
  });
  marketSocket.addEventListener('message', (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.channel === 'allMids' && message.data?.mids) updateLivePrices(message.data.mids);
  });
  marketSocket.addEventListener('error', () => { setConnectionStatus('RECONNECTING'); });
  marketSocket.addEventListener('close', () => {
    setConnectionStatus('RECONNECTING');
    const delay = Math.min(30000, 1000 * (2 ** socketRetry++));
    setTimeout(connectMarketStream, delay);
  });
}
$('#search').addEventListener('input', renderMarkets);
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); $('#search').focus(); }
  if (event.key === 'Escape' && document.activeElement === $('#search')) { $('#search').value = ''; renderMarkets(); $('#search').blur(); }
});
function updateClock() {
  $('#clock').textContent = `${new Intl.DateTimeFormat('en', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date())} UTC`;
}
updateClock();
setInterval(updateClock, 1000);
refreshMarkets();
connectMarketStream();
setInterval(refreshMarkets, CANDLE_REFRESH_MS);
