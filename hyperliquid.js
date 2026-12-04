const HL_INFO = 'https://api.hyperliquid.xyz/info';
const HL_WS = 'wss://api.hyperliquid.xyz/ws';
const FLOW_COINS = ['BTC', 'ETH', 'SOL', 'HYPE'];
const MAX_FLOW = 40;
const MAX_EVENTS = 10;
const $ = (selector) => document.querySelector(selector);
let markets = [];
let selected = '';
let marketFilter = 'all';
let flowFilter = 'all';
let recentTrades = [];
let marketSocket;
let socketRetry = 0;
let updateBusy = false;

function safeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}
function price(value) {
  const amount = safeNumber(value);
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: amount >= 1 ? 2 : 4, maximumFractionDigits: amount >= 1 ? 2 : 6 })}`;
}
function usd(value) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: Math.abs(value) >= 1000000 ? 'compact' : 'standard', maximumFractionDigits: Math.abs(value) >= 1000 ? 1 : 2 }).format(safeNumber(value));
}
function shortTime(timestamp) {
  const date = new Date(Number(timestamp));
  return Number.isNaN(date.getTime()) ? 'now' : new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }).format(date);
}
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
async function postInfo(payload) {
  const response = await fetch(HL_INFO, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Hyperliquid returned HTTP ${response.status}`);
  return response.json();
}
function updateSelection() {
  const market = markets.find((item) => item.coin === selected);
  if (!market) return;
  $('#selected-symbol').textContent = market.coin;
  $('#selected-name').textContent = `${market.coin} perpetual`;
  $('#selected-price').textContent = price(market.mark);
  $('#selected-price').className = market.change >= 0 ? 'gain' : 'loss';
}
function renderMarkets() {
  const query = $('#search').value.trim().toLowerCase();
  let visible = [...markets];
  if (marketFilter === 'gainers') visible = visible.filter((item) => item.change > 0);
  if (marketFilter === 'active') visible.sort((a, b) => b.volume - a.volume);
  visible = visible.filter((item) => item.coin.toLowerCase().includes(query));
  $('#ticker-rows').innerHTML = visible.slice(0, 30).map((item, index) => `<tr data-coin="${escapeHTML(item.coin)}" class="${selected === item.coin ? 'selected' : ''}" tabindex="0"><td class="rank">${String(index + 1).padStart(2, '0')}</td><td><b class="symb">${escapeHTML(item.coin)}</b><small class="company">PERP</small></td><td class="right mono">${price(item.mark)}</td><td class="right"><span class="change ${item.change >= 0 ? 'gain' : 'loss'}">${item.change >= 0 ? '+' : ''}${item.change.toFixed(2)}%</span></td><td class="right mono volume">${usd(item.volume)}</td></tr>`).join('');
  $('#empty').hidden = visible.length > 0;
  $('#ticker-rows').querySelectorAll('tr').forEach((row) => {
    const choose = () => { selected = row.dataset.coin; updateSelection(); renderMarkets(); };
    row.addEventListener('click', choose);
    row.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(); } });
  });
  updateSelection();
}
function renderFlow() {
  const list = recentTrades.filter((trade) => flowFilter === 'all' || (flowFilter === 'bullish' ? trade.buy : !trade.buy));
  $('#trade-list').innerHTML = list.length ? list.slice(0, MAX_FLOW).map((trade) => `<article class="post live-trade"><div class="post-head"><span class="avatar ${trade.buy ? 'green' : 'orange'}">${trade.buy ? 'B' : 'S'}</span><div class="author"><b>${escapeHTML(trade.coin)} · ${trade.buy ? 'BUY' : 'SELL'}</b><small>${shortTime(trade.time)} UTC</small></div><span class="trade-value">${usd(trade.size * trade.price)}</span></div><p>${trade.buy ? 'Buyer' : 'Seller'} filled ${Math.abs(trade.size).toLocaleString('en-US', { maximumFractionDigits: 5 })} ${escapeHTML(trade.coin)} at ${price(trade.price)}</p><div class="post-foot"><span>PRICE <b>${price(trade.price)}</b></span><a href="https://app.hyperliquid.xyz/explorer" target="_blank" rel="noopener noreferrer">Hyperliquid ↗</a></div></article>`).join('') : '<p class="live-empty">No trades in this filter yet.</p>';
  const buys = recentTrades.filter((trade) => trade.buy).length;
  const total = recentTrades.length;
  const buyPercent = total ? Math.round(buys / total * 100) : 0;
  $('#flow-sentiment').textContent = total ? `${buyPercent >= 50 ? 'BUY' : 'SELL'} FLOW ${Math.max(buyPercent, 100 - buyPercent)}%` : 'WAITING';
  $('#flow-sentiment').className = buyPercent >= 50 ? 'up' : 'down';
  $('#flow-bar').style.width = `${buyPercent}%`;
  $('#buy-share').textContent = `BUY ${buyPercent}%`;
  $('#sell-share').textContent = `SELL ${100 - buyPercent}%`;
}
function renderEvents() {
  const trades = recentTrades.filter((trade) => trade.size * trade.price >= 25000).slice(0, 7).map((trade) => ({
    kind: 'LARGE FILL', coin: trade.coin, time: trade.time, title: `${trade.buy ? 'Buy' : 'Sell'} of ${usd(trade.size * trade.price)} ${trade.coin}`, detail: `${Math.abs(trade.size).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${trade.coin} at ${price(trade.price)}`
  }));
  const signals = markets.filter((market) => Math.abs(market.change) >= 3).slice(0, 3).map((market) => ({
    kind: '24H MOVE', coin: market.coin, time: Date.now(), title: `${market.coin} ${market.change >= 0 ? 'up' : 'down'} ${Math.abs(market.change).toFixed(2)}%`, detail: `Mark ${price(market.mark)} · 24h volume ${usd(market.volume)}`
  }));
  const events = [...trades, ...signals].sort((a, b) => Number(b.time) - Number(a.time)).slice(0, MAX_EVENTS);
  $('#news-count').textContent = String(events.length).padStart(2, '0');
  $('#news-list').innerHTML = events.length ? events.map((event) => `<article class="headline live-event"><div class="headline-meta"><b class="category">${escapeHTML(event.kind)}</b><time>${shortTime(event.time)} UTC</time></div><h3>${escapeHTML(event.title)}</h3><div class="source"><span class="source-icon">${escapeHTML(event.coin.slice(0, 1))}</span> HYPERLIQUID <span class="muted">·</span> ${escapeHTML(event.detail)}</div><a class="event-coverage" href="https://news.google.com/search?q=${encodeURIComponent(`${event.coin} crypto`) }" target="_blank" rel="noopener noreferrer">Related coverage ↗</a></article>`).join('') : '<p class="live-empty">No large trades or standout market moves yet. Live events will appear here.</p>';
}
async function refreshMarkets() {
  if (updateBusy) return;
  updateBusy = true;
  try {
    const response = await postInfo({ type: 'metaAndAssetCtxs' });
    const meta = response[0];
    const contexts = response[1];
    if (!Array.isArray(meta?.universe) || !Array.isArray(contexts)) throw new Error('Unexpected market response.');
    const previousPrices = new Map(markets.map((market) => [market.coin, market.mark]));
    markets = meta.universe.map((asset, index) => {
      const context = contexts[index] || {};
      const mark = safeNumber(context.markPx || context.midPx || previousPrices.get(asset.name));
      const previous = safeNumber(context.prevDayPx);
      return { coin: asset.name, mark, change: previous && mark ? (mark / previous - 1) * 100 : 0, volume: safeNumber(context.dayNtlVlm), funding: safeNumber(context.funding), openInterest: safeNumber(context.openInterest) };
    }).filter((market) => market.mark > 0);
    if (!selected && markets.length) selected = markets[0].coin;
    const mids = response[2];
    if (mids && typeof mids === 'object') markets.forEach((market) => { if (mids[market.coin]) market.mark = safeNumber(mids[market.coin]); });
    renderMarkets();
    renderEvents();
    $('#market-updated').textContent = `Updated ${shortTime(Date.now())} UTC`;
    $('#market-status').textContent = `${markets.length} perpetual markets · prices stream live`;
    $('#market-status').classList.remove('status-error');
  } catch (error) {
    $('#market-status').textContent = `Market snapshot unavailable: ${error.message}`;
    $('#market-status').classList.add('status-error');
  } finally {
    updateBusy = false;
  }
}
function connectMarketStream() {
  if (marketSocket) marketSocket.close();
  marketSocket = new WebSocket(HL_WS);
  marketSocket.addEventListener('open', () => {
    socketRetry = 0;
    $('#flow-state').textContent = 'LIVE';
    marketSocket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
    FLOW_COINS.forEach((coin) => marketSocket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin } })));
  });
  marketSocket.addEventListener('message', (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.channel === 'allMids' && message.data?.mids) {
      const mids = message.data.mids;
      markets.forEach((market) => { if (mids[market.coin]) market.mark = safeNumber(mids[market.coin]); });
      renderMarkets();
      return;
    }
    if (message.channel !== 'trades' || !Array.isArray(message.data)) return;
    for (const raw of message.data) {
      const coin = String(raw.coin || '');
      const tradePrice = safeNumber(raw.px);
      const size = safeNumber(raw.sz);
      if (!coin || !tradePrice || !size) continue;
      recentTrades.unshift({ coin, price: tradePrice, size, buy: raw.side === 'B', time: safeNumber(raw.time) || Date.now() });
    }
    recentTrades = recentTrades.slice(0, MAX_FLOW);
    renderFlow();
    renderEvents();
    $('#flow-state').textContent = 'LIVE';
  });
  marketSocket.addEventListener('error', () => { $('#flow-state').textContent = 'RECONNECTING'; });
  marketSocket.addEventListener('close', () => {
    $('#flow-state').textContent = 'RECONNECTING';
    const delay = Math.min(30000, 1000 * (2 ** socketRetry++));
    setTimeout(connectMarketStream, delay);
  });
}
document.querySelectorAll('.filter').forEach((button) => button.addEventListener('click', () => {
  marketFilter = button.dataset.filter;
  document.querySelectorAll('.filter').forEach((item) => item.classList.toggle('active', item === button));
  renderMarkets();
}));
$('#search').addEventListener('input', renderMarkets);
document.querySelectorAll('.social-filter').forEach((button) => button.addEventListener('click', () => {
  flowFilter = button.dataset.social;
  document.querySelectorAll('.social-filter').forEach((item) => item.classList.toggle('active', item === button));
  renderFlow();
}));
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); $('#search').focus(); }
  if (event.key === 'Escape' && document.activeElement === $('#search')) { $('#search').value = ''; renderMarkets(); $('#search').blur(); }
});
$('#clock').textContent = new Intl.DateTimeFormat('en', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date()) + ' UTC';
setInterval(() => { $('#clock').textContent = new Intl.DateTimeFormat('en', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date()) + ' UTC'; }, 1000);
renderMarkets(); renderFlow(); renderEvents();
refreshMarkets();
connectMarketStream();
setInterval(refreshMarkets, 20000);
