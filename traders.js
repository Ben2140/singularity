const API_URL = 'https://stats-data.hyperliquid.xyz/api/leaderboard.json';
const INFO_URL = 'https://api.hyperliquid.xyz/info';
const LEADERBOARD_LIMIT = 12;
const DISPLAY_LIMIT = 5;
const REFRESH_MS = 90000;
const $traders = (selector) => document.querySelector(selector);
let traderLoadBusy = false;

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
function currency(value) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: Math.abs(number(value)) >= 1000000 ? 'compact' : 'standard', maximumFractionDigits: Math.abs(number(value)) >= 1000 ? 0 : 2 }).format(number(value));
}
function performanceFor(row) {
  const windows = row.windowPerformances;
  let month;
  let allTime;
  if (Array.isArray(windows)) {
    for (const entry of windows) {
      if (Array.isArray(entry) && entry[0] === 'month') month = entry[1];
      if (Array.isArray(entry) && entry[0] === 'allTime') allTime = entry[1];
    }
  } else if (windows && typeof windows === 'object') {
    month = windows.month;
    allTime = windows.allTime;
  }
  const period = month || allTime || {};
  return { pnl: number(period.pnl), period: month ? '30D' : 'ALL-TIME' };
}
async function getJSON(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(18000) });
  if (!response.ok) throw new Error(`Hyperliquid returned HTTP ${response.status}`);
  return response.json();
}
function normalizeRows(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.leaderboardRows)) return data.leaderboardRows;
  if (Array.isArray(data?.rows)) return data.rows;
  return [];
}
async function getAccount(row) {
  const address = row.ethAddress || row.account || row.user || row.address;
  if (typeof address !== 'string' || !/^0x[a-f\d]{40}$/i.test(address)) return null;
  const state = await getJSON(INFO_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'clearinghouseState', user: address }) });
  const positions = (state.assetPositions || []).map((item) => item.position).filter((position) => position && number(position.szi) !== 0).map((position) => ({
    coin: String(position.coin || 'Unknown'), size: number(position.szi), value: number(position.positionValue), pnl: number(position.unrealizedPnl)
  })).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const performance = performanceFor(row);
  return { address, displayName: typeof row.displayName === 'string' ? row.displayName : '', pnl: performance.pnl, period: performance.period, positions };
}
function addText(parent, tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  parent.append(element);
  return element;
}
function makePosition(position) {
  const row = document.createElement('div');
  row.className = 'position-row';
  addText(row, 'b', 'position-coin', position.coin);
  addText(row, 'span', 'position-side', `${position.size > 0 ? 'LONG' : 'SHORT'} · ${Math.abs(position.size).toLocaleString('en-US', { maximumFractionDigits: 4 })}`);
  addText(row, 'span', 'position-value', currency(position.value));
  addText(row, 'span', `position-pnl ${position.pnl >= 0 ? 'positive' : 'negative'}`, `${position.pnl >= 0 ? '+' : ''}${currency(position.pnl)} uPnL`);
  return row;
}
function makeTrader(trader, rank) {
  const card = document.createElement('article');
  card.className = 'trader-card';
  const top = document.createElement('div');
  top.className = 'trader-topline';
  const identity = document.createElement('div');
  identity.className = 'trader-identity';
  addText(identity, 'span', 'trader-rank', String(rank).padStart(2, '0'));
  const wallet = document.createElement('a');
  wallet.className = 'trader-wallet';
  wallet.href = `https://app.hyperliquid.xyz/explorer/address/${encodeURIComponent(trader.address)}`;
  wallet.target = '_blank';
  wallet.rel = 'noopener noreferrer';
  wallet.textContent = trader.displayName || `${trader.address.slice(0, 6)}…${trader.address.slice(-4)}`;
  wallet.title = trader.address;
  identity.append(wallet);
  const profit = document.createElement('div');
  profit.className = 'trader-profit';
  addText(profit, 'small', '', `${trader.period} PNL`);
  addText(profit, 'b', 'positive', `+${currency(trader.pnl)}`);
  top.append(identity, profit);
  card.append(top);
  addText(card, 'div', 'positions-label', `OPEN POSITIONS · ${trader.positions.length}`);
  const positions = document.createElement('div');
  positions.className = 'positions-list';
  trader.positions.slice(0, 3).forEach((position) => positions.append(makePosition(position)));
  card.append(positions);
  return card;
}
async function loadTraders() {
  if (traderLoadBusy) return;
  traderLoadBusy = true;
  const status = $traders('#traders-status');
  const list = $traders('#traders-list');
  const refresh = $traders('#traders-refresh');
  refresh.disabled = true;
  status.textContent = 'Fetching profitable wallets and their current positions…';
  try {
    const data = await getJSON(API_URL);
    const rows = normalizeRows(data);
    if (!rows.length) throw new Error('Leaderboard response did not contain trader rows.');
    const candidates = rows.map((row) => ({ row, ...performanceFor(row) })).filter((item) => item.pnl > 0).sort((a, b) => b.pnl - a.pnl).slice(0, LEADERBOARD_LIMIT);
    if (!candidates.length) throw new Error('No profitable leaderboard accounts were returned.');
    const results = await Promise.allSettled(candidates.map(({ row }) => getAccount(row)));
    const traders = results.filter((result) => result.status === 'fulfilled' && result.value?.positions.length).map((result) => result.value).sort((a, b) => b.pnl - a.pnl).slice(0, DISPLAY_LIMIT);
    if (!traders.length) throw new Error('No profitable wallets with open positions were found.');
    list.replaceChildren(...traders.map(makeTrader));
    status.textContent = `Showing ${traders.length} profitable accounts · updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (error) {
    status.textContent = 'Live trader data unavailable.';
    if (!list.children.length || list.querySelector('.traders-error')) {
      const message = document.createElement('p');
      message.className = 'traders-error';
      message.textContent = `${error.message} Check the leaderboard feed or try again shortly.`;
      list.replaceChildren(message);
    }
  } finally {
    refresh.disabled = false;
    traderLoadBusy = false;
  }
}
$traders('#traders-refresh').addEventListener('click', loadTraders);
loadTraders();
setInterval(loadTraders, REFRESH_MS);
