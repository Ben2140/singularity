const API_URL = 'https://api.hyperliquid.xyz/info';
const LEADERBOARD_SIZE = 30;
const DISPLAY_LIMIT = 5;
const $traders = (selector) => document.querySelector(selector);

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function currency(value, compact = false) {
  const amount = number(value);
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', maximumFractionDigits: Math.abs(amount) >= 1000 ? 0 : 2,
    notation: compact && Math.abs(amount) >= 1000000 ? 'compact' : 'standard'
  }).format(amount);
}

function performanceFor(row) {
  const windows = row.windowPerformances;
  let month;
  let allTime;
  if (Array.isArray(windows)) {
    for (const entry of windows) {
      if (!Array.isArray(entry)) continue;
      if (entry[0] === 'month') month = entry[1];
      if (entry[0] === 'allTime') allTime = entry[1];
    }
  } else if (windows && typeof windows === 'object') {
    month = windows.month;
    allTime = windows.allTime;
  }
  const result = month || allTime || {};
  return { pnl: number(result.pnl), period: month ? '30D' : 'ALL-TIME' };
}

async function postInfo(payload) {
  const response = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(18000)
  });
  if (!response.ok) throw new Error(`Hyperliquid API returned ${response.status}`);
  return response.json();
}

async function getAccount(row) {
  const address = row.ethAddress || row.account || row.user;
  if (typeof address !== 'string' || !/^0x[a-f\d]{40}$/i.test(address)) return null;
  const state = await postInfo({ type: 'clearinghouseState', user: address });
  const positions = (state.assetPositions || []).map(({ position }) => position).filter((position) => {
    return position && number(position.szi) !== 0;
  }).map((position) => ({
    coin: String(position.coin || 'Unknown'),
    size: number(position.szi),
    value: number(position.positionValue),
    entry: number(position.entryPx),
    pnl: number(position.unrealizedPnl)
  })).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  return { address, displayName: typeof row.displayName === 'string' ? row.displayName : '', pnl: performanceFor(row).pnl, period: performanceFor(row).period, positions };
}

function addText(parent, tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  parent.append(element);
  return element;
}

function makePosition(position) {
  const card = document.createElement('div');
  card.className = 'position-row';
  const coin = addText(card, 'b', 'position-coin', position.coin);
  coin.title = position.coin;
  addText(card, 'span', 'position-side', `${position.size > 0 ? 'LONG' : 'SHORT'} · ${Math.abs(position.size).toLocaleString('en-US', { maximumFractionDigits: 4 })}`);
  addText(card, 'span', 'position-value', currency(position.value, true));
  addText(card, 'span', `position-pnl ${position.pnl >= 0 ? 'positive' : 'negative'}`, `${position.pnl >= 0 ? '+' : ''}${currency(position.pnl, true)} uPnL`);
  return card;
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
  wallet.href = `https://app.hyperliquid.xyz/explorer/address/${trader.address}`;
  wallet.target = '_blank';
  wallet.rel = 'noopener noreferrer';
  wallet.textContent = trader.displayName || `${trader.address.slice(0, 6)}…${trader.address.slice(-4)}`;
  wallet.title = trader.address;
  identity.append(wallet);
  const profit = document.createElement('div');
  profit.className = 'trader-profit';
  addText(profit, 'small', '', `${trader.period} PNL`);
  addText(profit, 'b', 'positive', `+${currency(trader.pnl, true)}`);
  top.append(identity, profit);
  card.append(top);
  addText(card, 'div', 'positions-label', `OPEN POSITIONS · ${trader.positions.length}`);
  const positions = document.createElement('div');
  positions.className = 'positions-list';
  trader.positions.slice(0, 4).forEach((position) => positions.append(makePosition(position)));
  card.append(positions);
  const assets = [...new Set(trader.positions.slice(0, 4).map((position) => position.coin))];
  const news = document.createElement('a');
  news.className = 'related-news';
  news.href = `https://news.google.com/search?q=${encodeURIComponent(`${assets.join(' OR ')} crypto market`)}`;
  news.target = '_blank';
  news.rel = 'noopener noreferrer';
  news.textContent = `↗ Related coverage: ${assets.join(', ')}`;
  card.append(news);
  return card;
}

async function loadTraders() {
  const status = $traders('#traders-status');
  const list = $traders('#traders-list');
  const refresh = $traders('#traders-refresh');
  refresh.disabled = true;
  list.replaceChildren();
  status.textContent = 'Fetching leaderboard and open positions…';
  try {
    const data = await postInfo({ type: 'leaderboard' });
    const rows = Array.isArray(data) ? data : data.leaderboardRows || data.rows || [];
    if (!rows.length) throw new Error('The leaderboard response was empty.');
    const profitable = rows.map((row) => ({ row, ...performanceFor(row) }))
      .filter((entry) => entry.pnl > 0)
      .sort((a, b) => b.pnl - a.pnl)
      .slice(0, LEADERBOARD_SIZE);
    if (!profitable.length) throw new Error('No profitable leaderboard accounts were returned.');
    const accounts = await Promise.allSettled(profitable.map(({ row }) => getAccount(row)));
    const traders = accounts.filter((result) => result.status === 'fulfilled' && result.value && result.value.positions.length > 0)
      .map((result) => result.value)
      .sort((a, b) => b.pnl - a.pnl)
      .slice(0, DISPLAY_LIMIT);
    if (!traders.length) throw new Error('No profitable traders with currently open positions were found.');
    traders.forEach((trader, index) => list.append(makeTrader(trader, index + 1)));
    status.textContent = `Showing ${traders.length} profitable accounts · updated ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
  } catch (error) {
    status.textContent = 'Live trader data is unavailable right now.';
    const message = error && error.message ? error.message : 'Please try again shortly.';
    addText(list, 'p', 'traders-error', `${message} The static dashboard remains available; this panel requires access to Hyperliquid’s public API.`);
  } finally {
    refresh.disabled = false;
  }
}

$traders('#traders-refresh').addEventListener('click', loadTraders);
loadTraders();
