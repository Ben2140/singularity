const HL_INFO = 'https://api.hyperliquid.xyz/info';
const HL_WS = 'wss://api.hyperliquid.xyz/ws';
const $ = (selector) => document.querySelector(selector);
let markets = [];
let selected = '';
let marketFilter = 'all';
let marketSocket;
let socketRetry = 0;
let updateBusy = false;

function safeNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
function price(value) {
  const amount = safeNumber(value);
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: amount >= 1 ? 2 : 4, maximumFractionDigits: amount >= 1 ? 2 : 6 })}`;
}
function usd(value) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: Math.abs(value) >= 1e6 ? 'compact' : 'standard', maximumFractionDigits: Math.abs(value) >= 1000 ? 1 : 2 }).format(safeNumber(value));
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
  if (marketFilter === 'all') visible.sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  if (marketFilter === 'gainers') visible = visible.filter((item) => item.change > 0).sort((a, b) => b.change - a.change);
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
async function refreshMarkets() {
  if (updateBusy) return;
  updateBusy = true;
  try {
    const response = await postInfo({ type: 'metaAndAssetCtxs' });
    const meta = response[0];
    const contexts = response[1];
    if (!Array.isArray(meta?.universe) || !Array.isArray(contexts)) throw new Error('Unexpected market response.');
    markets = meta.universe.map((asset, index) => {
      const context = contexts[index] || {};
      const mark = safeNumber(context.markPx || context.midPx);
      const previous = safeNumber(context.prevDayPx);
      return { coin: asset.name, mark, change: previous && mark ? (mark / previous - 1) * 100 : 0, volume: safeNumber(context.dayNtlVlm) };
    }).filter((market) => market.mark > 0);
    if (!selected && markets.length) selected = markets[0].coin;
    renderMarkets();
    $('#market-updated').textContent = `Updated ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }).format(new Date())} UTC`;
    $('#market-status').textContent = `${markets.length} Hyperliquid perpetual markets · live mark prices`;
    $('#market-status').classList.remove('status-error');
  } catch (error) {
    $('#market-status').textContent = `Market data unavailable: ${error.message}`;
    $('#market-status').classList.add('status-error');
  } finally {
    updateBusy = false;
  }
}
function connectMarketStream() {
  marketSocket = new WebSocket(HL_WS);
  marketSocket.addEventListener('open', () => {
    socketRetry = 0;
    marketSocket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
  });
  marketSocket.addEventListener('message', (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.channel !== 'allMids' || !message.data?.mids) return;
    const mids = message.data.mids;
    markets.forEach((market) => { if (mids[market.coin]) market.mark = safeNumber(mids[market.coin]); });
    renderMarkets();
  });
  marketSocket.addEventListener('error', () => { $('#market-status').textContent = 'Price stream reconnecting; using latest available snapshot.'; });
  marketSocket.addEventListener('close', () => {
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
setInterval(refreshMarkets, 30000);
