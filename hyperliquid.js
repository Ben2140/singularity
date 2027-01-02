'use strict';

const HL_INFO = 'https://api.hyperliquid.xyz/info';
const BINANCE_API = 'https://fapi.binance.com';
const MINUTE_MS = 60 * 1000;
const WINDOW_MINUTES = 15;
const SCAN_LIMIT = 50;
const DISPLAY_LIMIT = 10;
const REFRESH_MS = 2 * MINUTE_MS;
const KEY_LEVEL_CARD_IDLE_MS = 10000;
const $ = selector => document.querySelector(selector);
const sources = {
  Hyperliquid: { records: [], status: 'WAITING', scanned: 0, total: 0 },
  Binance: { records: [], status: 'WAITING', scanned: 0, total: 0 }
};
let refreshing = false;
let topKey = '';
let currentMarketTopAssets = [];
let latestItems = new Map();
let keyLevelCardIdleTimer = null;

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function assetLabel(coin) {
  return String(coin).split(':').at(-1);
}
function price(value) {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: value >= 1 ? 2 : 4, maximumFractionDigits: value >= 1 ? 2 : 6 })}`;
}
function percent(value) {
  if (!Number.isFinite(value)) return { text: '—', className: '' };
  return { text: `${value > 0 ? '+' : ''}${value.toFixed(2)}%`, className: value > 0 ? ' up' : value < 0 ? ' down' : '' };
}
function windowEnd() {
  return Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
}
function tradeCount(value) {
  if (value === null || value === '' || value === undefined) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}
function sumCandles(candles, end, getTime, getCount) {
  const counts = new Map();
  for (const candle of candles) {
    const time = Number(getTime(candle));
    const count = tradeCount(getCount(candle));
    if (time >= end - WINDOW_MINUTES * MINUTE_MS && time < end && time % MINUTE_MS === 0 && count !== null) {
      counts.set(time, count);
    }
  }
  if (counts.size !== WINDOW_MINUTES) return null;
  return [...counts.values()].reduce((sum, count) => sum + count, 0);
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
async function loadHyperliquid(end) {
  let dexNames = [];
  let discoveryPartial = false;
  try {
    const dexes = await hlInfo({ type: 'perpDexs' });
    if (!Array.isArray(dexes)) throw new Error('Unexpected DEX response');
    dexNames = [...new Set(dexes.filter(dex => dex && typeof dex.name === 'string' && dex.name).map(dex => dex.name))];
  } catch (error) {
    console.warn('Hyperliquid builder DEX discovery unavailable', error);
    discoveryPartial = true;
  }
  const dexes = ['', ...dexNames].map(name => ({ symbol: name || 'default', name }));
  const markets = await scanCandidates(dexes, async dex => {
    const response = await hlInfo(dex.name ? { type: 'metaAndAssetCtxs', dex: dex.name } : { type: 'metaAndAssetCtxs' });
    if (!Array.isArray(response?.[0]?.universe) || !Array.isArray(response[1])) throw new Error('Unexpected market response');
    return response[0].universe.map((asset, index) => {
      const context = response[1][index] || {};
      const mark = Number(context.markPx), previous = Number(context.prevDayPx);
      return { symbol: asset.name, coin: asset.name, price: mark, volume: Number(context.dayNtlVlm), previous, change: previous > 0 ? (mark / previous - 1) * 100 : null };
    }).filter(item => typeof item.symbol === 'string' && Number.isFinite(item.price) && item.price > 0 && Number.isFinite(item.volume) && item.volume >= 0);
  });
  discoveryPartial ||= markets.length !== dexes.length;
  const candidates = markets.flat().sort((a, b) => b.volume - a.volume).slice(0, SCAN_LIMIT);
  if (!candidates.length) throw new Error('No eligible perpetual markets');
  const records = await scanCandidates(candidates, async market => {
    const candles = await hlInfo({ type: 'candleSnapshot', req: { coin: market.coin, interval: '1m', startTime: end - WINDOW_MINUTES * MINUTE_MS, endTime: end - 1 } });
    if (!Array.isArray(candles)) throw new Error('Unexpected candle response');
    const count = sumCandles(candles, end, item => item.t, item => item.n);
    return count === null ? null : { ...market, count, end };
  });
  return { records, total: candidates.length, discoveryPartial, candidateSymbols: candidates.map(item => item.symbol) };
}
async function loadBinance(end) {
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
    .map(item => ({ symbol: item.symbol, coin: eligible.get(item.symbol), price: Number(item.lastPrice), volume: Number(item.quoteVolume), change: item.priceChangePercent === undefined || item.priceChangePercent === '' ? null : Number(item.priceChangePercent) }))
    .sort((a, b) => b.volume - a.volume).slice(0, SCAN_LIMIT);
  if (!candidates.length) throw new Error('No eligible perpetual markets');
  const records = await scanCandidates(candidates, async market => {
    const candles = await getJSON(`${BINANCE_API}/fapi/v1/klines?symbol=${encodeURIComponent(market.symbol)}&interval=1m&startTime=${end - WINDOW_MINUTES * MINUTE_MS}&endTime=${end - 1}&limit=${WINDOW_MINUTES}`);
    if (!Array.isArray(candles)) throw new Error('Unexpected candle response');
    const count = sumCandles(candles, end, item => item?.[0], item => item?.[8]);
    return count === null ? null : { ...market, count, end };
  });
  return { records, total: candidates.length, candidateSymbols: candidates.map(item => item.symbol) };
}
function flash(cell, direction) {
  cell.classList.remove('flash-up', 'flash-down');
  void cell.offsetWidth;
  cell.classList.add(direction > 0 ? 'flash-up' : 'flash-down');
}
// Updates existing rows in place so live changes animate instead of rebuilding the table.
function patchRows(tbody, html) {
  if (!tbody.children || typeof document.createElement !== 'function') { tbody.innerHTML = html; return; }
  const template = document.createElement('template');
  template.innerHTML = html;
  const existing = new Map([...tbody.children].map(row => [row.dataset.coin, row]));
  [...template.content.children].forEach((next, index) => {
    const row = existing.get(next.dataset.coin);
    existing.delete(next.dataset.coin);
    if (!row) { tbody.insertBefore(next, tbody.children[index] || null); return; }
    [...next.children].forEach((cell, column) => {
      const current = row.children[column];
      if (column === 0) return;
      const before = Number(current.dataset.value), after = Number(cell.dataset.value);
      if (current.textContent !== cell.textContent) current.textContent = cell.textContent;
      if (current.className.replace(/ flash-(up|down)/g, '') !== cell.className) current.className = cell.className;
      if (cell.dataset.value !== undefined) {
        current.dataset.value = cell.dataset.value;
        if (Number.isFinite(before) && after !== before) flash(current, after - before);
      }
    });
    if (tbody.children[index] !== row) tbody.insertBefore(row, tbody.children[index] || null);
  });
  existing.forEach(row => row.remove());
}
function renderMarkets() {
  const combined = new Map();
  for (const [source, state] of Object.entries(sources)) {
    for (const record of state.records) {
      const coin = assetLabel(record.coin);
      const item = combined.get(coin) || { coin, count: 0 };
      item.count += record.count;
      const better = !item.record || (source === 'Hyperliquid' && item.source !== 'Hyperliquid')
        || (source === item.source && record.volume > item.record.volume);
      if (better) { item.record = record; item.source = source; }
      combined.set(coin, item);
    }
  }
  const all = [...combined.values()].sort((a, b) => b.count - a.count || a.coin.localeCompare(b.coin));
  latestItems = new Map(all.map(item => [item.coin, item]));
  const top = all.slice(0, DISPLAY_LIMIT).map(item => item.coin);
  if (top.join(',') !== topKey) {
    topKey = top.join(',');
    currentMarketTopAssets = top;
    if (top.length && typeof onTopAssets === 'function') onTopAssets(top);
    if (typeof onTopLiquidationAssets === 'function') onTopLiquidationAssets(top);
  }
  const visible = all.slice(0, DISPLAY_LIMIT);
  patchRows($('#ticker-rows'), visible.map(item => {
    const icon = /^[a-z0-9]+$/i.test(item.coin) ? `<img src="https://cdn.jsdelivr.net/gh/atomiclabs/cryptocurrency-icons@master/32/color/${item.coin.toLowerCase()}.png" alt="" loading="lazy">` : '';
    const initial = item.coin.slice(0, 1).toUpperCase();
    const change = percent(item.record.change);
    return `<tr data-coin="${escapeHTML(item.coin)}"><td><button type="button" class="asset ticker-trigger" aria-label="Show ${escapeHTML(item.coin)} key levels and wallets"><span class="asset-icon" aria-hidden="true"><span>${escapeHTML(initial)}</span>${icon}</span><b class="symb">${escapeHTML(item.coin)}</b></button></td><td class="right mono price-cell" data-value="${item.record.price}">${price(item.record.price)}</td><td class="right mono change-cell${change.className}">${change.text}</td></tr>`;
  }).join(''));
  $('#ticker-rows').querySelectorAll('img').forEach(image => image.addEventListener('error', () => image.remove(), { once: true }));
  if (typeof applySignals === 'function') applySignals();
  if (typeof applyEarly === 'function') applyEarly();
  refreshKeyLevelCard();
  $('#market-loading').hidden = all.length > 0;
  $('#market-loading').textContent = refreshing ? 'Loading exchange candles…' : 'No current candle counts available. Retrying…';
  const details = Object.entries(sources).map(([name, value]) => `${name}: ${value.status}${value.total ? ` ${value.scanned}/${value.total} scanned` : ''}`).join(' · ');
  const ends = Object.values(sources).flatMap(state => state.records.map(record => record.end)).filter(Number.isFinite);
  const oldest = ends.length ? Math.min(...ends) : null;
  const stale = oldest !== null && Date.now() - oldest > 6 * MINUTE_MS;
  const ready = all.length > 0;
  const complete = Object.values(sources).every(state => state.status === 'OK'
    && state.records.every(record => Date.now() - record.end <= 6 * MINUTE_MS));
  $('#market-status').textContent = `${details}. Rankings may include older 15-minute windows when scans are incomplete.${oldest !== null ? ` Oldest window ended ${new Date(oldest).toISOString()}.` : ''}`;
  $('#connection-state').textContent = ready ? stale ? 'STALE RANKINGS' : complete ? 'DATA AVAILABLE' : 'PARTIAL DATA' : refreshing ? 'LOADING' : 'UNAVAILABLE';
  $('#connection-state').title = ready && !complete ? 'Rankings may include older 15-minute windows when exchange scans are incomplete.' : '';
  $('#market-live-dot').classList.toggle('live', ready && !stale);
}
async function refreshMarkets() {
  if (refreshing) return;
  refreshing = true;
  renderMarkets();
  const end = windowEnd();
  const updates = await Promise.all(Object.entries({ Hyperliquid: loadHyperliquid, Binance: loadBinance }).map(async ([name, load]) => {
    let state;
    try {
      const { records, total, discoveryPartial, candidateSymbols } = await load(end);
      state = { records, total, scanned: records.length, status: records.length ? records.length === total && !discoveryPartial ? 'OK' : 'PARTIAL' : 'UNAVAILABLE' };
      if (state.status !== 'OK') {
        const fresh = new Set(records.map(record => record.symbol));
        const candidates = Array.isArray(candidateSymbols) && !discoveryPartial ? new Set(candidateSymbols) : null;
        const retained = sources[name].records.filter(record => !fresh.has(record.symbol) && (!candidates || candidates.has(record.symbol)));
        state.records = [...records, ...retained];
        if (!records.length && retained.length) state.status = 'STALE';
      }
    } catch (error) {
      console.warn(`${name} market data unavailable`, error);
      state = sources[name].records.length ? { ...sources[name], scanned: 0, status: 'STALE' }
        : { records: [], total: 0, scanned: 0, status: 'UNAVAILABLE' };
    }
    return [name, state];
  }));
  for (const [name, state] of updates) sources[name] = state;
  refreshing = false;
  renderMarkets();
}
// Live prices and 24h changes between candle refreshes; cell changes are throttled to one render per second.
let liveTimer = null;
function scheduleLiveRender() {
  if (liveTimer) return;
  liveTimer = setTimeout(() => { liveTimer = null; renderMarkets(); }, 1000);
}
const liveReconnects = [];
let marketSuspended = false;
// Reconnects on close and also when a backgrounded mobile tab leaves the socket open but silent.
function liveStream(url, onOpen, onMessage) {
  if (typeof WebSocket !== 'function') return;
  let retries = 0, heartbeat, current = 0, lastMessage = Date.now(), timer;
  const connect = () => {
    const id = ++current;
    let socket;
    clearTimeout(timer);
    const retry = () => { if (id !== current) return; clearInterval(heartbeat); timer = setTimeout(connect, Math.min(30000, 1000 * 2 ** retries++)); };
    try { socket = new WebSocket(url); } catch (error) { retry(); return; }
    lastMessage = Date.now();
    socket.addEventListener('open', () => { if (id !== current) return; retries = 0; heartbeat = onOpen(socket); });
    socket.addEventListener('message', event => {
      if (id !== current || marketSuspended || document.visibilityState === 'hidden') return;
      lastMessage = Date.now();
      try { if (onMessage(JSON.parse(event.data))) scheduleLiveRender(); } catch (error) { /* ignore malformed frames */ }
    });
    socket.addEventListener('close', retry);
    reconnect.socket = socket;
  };
  const reconnect = () => { clearInterval(heartbeat); try { reconnect.socket?.close(); } catch (error) { /* already closed */ } connect(); };
  reconnect.silentMs = () => Date.now() - lastMessage;
  liveReconnects.push(reconnect);
  connect();
}
function startLivePrices() {
  liveStream('wss://api.hyperliquid.xyz/ws', socket => {
    socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
    return setInterval(() => { if (socket.readyState === 1) socket.send(JSON.stringify({ method: 'ping' })); }, 30000);
  }, message => {
    const mids = message.channel === 'allMids' ? message.data?.mids : null;
    if (!mids) return false;
    let changed = false;
    for (const record of sources.Hyperliquid.records) {
      const mid = Number(mids[record.coin]);
      if (!(mid > 0) || mid === record.price) continue;
      record.price = mid;
      if (record.previous > 0) record.change = (mid / record.previous - 1) * 100;
      changed = true;
    }
    return changed;
  });
  liveStream('wss://fstream.binance.com/ws/!miniTicker@arr', () => null, message => {
    if (!Array.isArray(message)) return false;
    const records = new Map(sources.Binance.records.map(record => [record.symbol, record]));
    let changed = false;
    for (const ticker of message) {
      const record = records.get(ticker?.s), last = Number(ticker?.c), open = Number(ticker?.o);
      if (!record || !(last > 0) || last === record.price) continue;
      record.price = last;
      if (open > 0) record.change = (last / open - 1) * 100;
      changed = true;
    }
    return changed;
  });
}
// Hover, focus or tap on a ticker shows its daily/weekly/weekend key levels.
const levelCard = { coin: null, pinned: false, levels: [], element: null, row: null, request: 0 };
function levelIds(item) {
  return item.source === 'Hyperliquid' ? { hl: item.record.coin } : { hl: item.coin, binance: item.record.symbol };
}
function cardElement() {
  if (!levelCard.element) {
    levelCard.element = document.createElement('div');
    levelCard.element.id = 'key-levels-card';
    levelCard.element.setAttribute('role', 'region');
    levelCard.element.setAttribute('aria-label', 'Market details');
    levelCard.element.hidden = true;
    for (const eventName of ['pointermove', 'pointerdown', 'keydown', 'focusin', 'click']) {
      levelCard.element.addEventListener(eventName, resetKeyLevelCardIdleTimer);
    }
    document.body.append(levelCard.element);
  }
  return levelCard.element;
}
function hideKeyLevelCard() {
  clearTimeout(keyLevelCardIdleTimer);
  keyLevelCardIdleTimer = null;
  levelCard.coin = null;
  levelCard.pinned = false;
  levelCard.request++;
  if (levelCard.element) levelCard.element.hidden = true;
}
function resetKeyLevelCardIdleTimer() {
  clearTimeout(keyLevelCardIdleTimer);
  if (!levelCard.coin) return;
  keyLevelCardIdleTimer = setTimeout(hideKeyLevelCard, KEY_LEVEL_CARD_IDLE_MS);
}
function positionKeyLevelCard() {
  const card = cardElement(), rect = levelCard.row.getBoundingClientRect();
  const width = card.offsetWidth, height = card.offsetHeight;
  const liquidationPanel = document.querySelector('.liquidation-panel');
  if (window.innerWidth > 1100 && liquidationPanel) {
    const panel = liquidationPanel.getBoundingClientRect();
    const left = Math.max(panel.left + 12, Math.min(panel.right - width - 12, window.innerWidth - width - 8));
    const top = Math.max(panel.top + 16, Math.min(rect.top, panel.bottom - height - 16, window.innerHeight - height - 8));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    return;
  }
  const left = Math.max(8, Math.min(rect.left + 12, window.innerWidth - width - 8));
  const below = rect.bottom + height <= window.innerHeight;
  card.style.left = `${left}px`;
  card.style.top = `${Math.max(8, below ? rect.bottom - 1 : rect.top - height + 1)}px`;
}
function appendTraderHighlights(target, text) {
  const pattern = /(?:Risk flag|Tight estimated liquidation buffer|Scale matters|The other window is green too|A useful counterpoint)|-?\$[\d,.]+[MK]?(?: in unrealized (?:profit|loss))?|\$[a-z][a-z0-9:_-]*|\b(?:long|short)\b|\b\d+(?:\.\d+)?x\b|\b(?:less than )?\d+(?:\.\d+)?%/gi;
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    target.append(text.slice(end, match.index));
    const highlight = document.createElement('span');
    const value = match[0];
    highlight.className = /loss|risk flag|tight estimated liquidation buffer|^-\$|\bshort\b/i.test(value) ? 'trader-negative'
      : /profit|\blong\b|other window is green/i.test(value) ? 'trader-positive' : 'trader-highlight';
    highlight.textContent = value;
    target.append(highlight);
    end = match.index + value.length;
  }
  target.append(text.slice(end));
}
function drawKeyLevelCard() {
  const item = latestItems.get(levelCard.coin);
  if (!item) { hideKeyLevelCard(); return; }
  const current = item.record.price;
  const levels = groupKeyLevels(extendKeyLevels(levelCard.levels, current));
  const nearest = levels.reduce((best, level) => (!best || Math.abs(level.value - current) < Math.abs(best.value - current) ? level : best), null);
  const title = document.createElement('p');
  title.className = 'kl-title';
  title.textContent = `${item.coin} KEY LEVELS · UTC`;
  const now = document.createElement('p');
  now.className = 'kl-now';
  now.textContent = `Price ${klPrice(current)}`;
  const body = levels.length ? levels.map(level => {
    const row = document.createElement('p');
    row.className = `kl-row kl-${level.kind.toLowerCase()}${level.levels.some(item => item.scope === 'Weekly' || item.scope === 'Weekend') ? ' kl-period' : ''}${level === nearest ? ' nearest' : ''}`;
    const name = document.createElement('b'), value = document.createElement('b'), away = document.createElement('i');
    name.textContent = level.label;
    value.textContent = [...new Set(level.levels.map(item => klPrice(item.value)))].join(' / ');
    const distance = (level.value / current - 1) * 100;
    away.textContent = `${distance > 0 ? '+' : ''}${distance.toFixed(2)}%`;
    row.append(name, value, away);
    return row;
  }) : [Object.assign(document.createElement('p'), { className: 'kl-empty', textContent: levelCard.loading ? 'Loading key levels…' : 'Key levels unavailable.' })];
  const matches = levelCard.whales ? findWhaleStories(levelCard.whales, item.coin) : [];
  const sections = [];
  if (matches.length) {
    const whales = document.createElement('div');
    whales.className = 'whale-section';
    for (const { period, whale } of matches) {
      const row = document.createElement('div');
      row.className = 'whale-row';
      const time = whale.snapshotTime || levelCard.whales.time, session = levelCard.whales.session;
      const voice = whaleVoice(whale.address, levelCard.whales.accounts, session?.start ?? time);
      const story = whaleStory(whale, period, time, session?.name, voice);
      const parts = whaleStoryParts(whale, period, time, session?.name, voice);
      const heading = document.createElement('p');
      const link = document.createElement('a');
      link.href = parts.profileUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = `${whale.address} · Hyperdash wallet profile`;
      link.setAttribute('aria-label', `${parts.address} · Hyperdash wallet profile`);
      link.textContent = parts.address;
      heading.append(`${parts.storyLead} `, link);
      appendTraderHighlights(heading, parts.performance);
      const pnlLine = whalePnlLine(whale);
      const banner = document.createElement('p');
      banner.className = 'whale-pnl';
      for (const segment of pnlLine.split(' · ')) {
        const chip = document.createElement('b');
        chip.className = segment.includes('PnL -') ? 'trader-negative' : 'trader-positive';
        chip.textContent = segment;
        banner.append(chip);
      }
      const fills = whaleFills(whale.address);
      const playbook = fills ? whaleHistory(fills, whale.position.coin) : '';
      const history = document.createElement('p');
      history.className = 'whale-history';
      appendTraderHighlights(history, playbook || (fills === null ? 'Trading history unavailable right now.' : 'Loading trading history…'));
      if (fills === undefined) {
        const request = levelCard.request;
        loadWhaleFills(whale.address).then(() => {
          if (levelCard.request === request && levelCard.coin && !levelCard.element.hidden) drawKeyLevelCard();
        });
      }
      const text = document.createElement('p');
      appendTraderHighlights(text, parts.positionText);
      const detailRow = document.createElement('div');
      detailRow.className = 'whale-details';
      const details = document.createElement('p');
      appendTraderHighlights(details, parts.details);
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'whale-copy';
      copy.textContent = '⧉';
      copy.setAttribute('aria-label', `Copy ${period === 'day' ? 'daily' : 'weekly'} trader story`);
      copy.title = 'Copy story';
      copy.addEventListener('click', async () => {
        const fullStory = [story, pnlLine, playbook].filter(Boolean).join('\n\n');
        try {
          if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
            const html = `<p>${escapeHTML(parts.storyLead)} <a href="${escapeHTML(parts.profileUrl)}">${escapeHTML(parts.address)}</a>${escapeHTML(parts.performance)}</p>`
              + [parts.positionText, parts.details, pnlLine, playbook].filter(Boolean)
                .map(part => `<p>${escapeHTML(part).replace(/\n/g, '<br>')}</p>`).join('');
            await navigator.clipboard.write([new ClipboardItem({
              'text/plain': new Blob([fullStory], { type: 'text/plain' }),
              'text/html': new Blob([html], { type: 'text/html' })
            })]);
          } else {
            await navigator.clipboard.writeText(fullStory);
          }
          copy.textContent = '✓';
          copy.title = 'Copied';
          copy.setAttribute('aria-label', 'Story copied');
        } catch (error) {
          console.warn('Could not copy whale story', error);
          copy.textContent = '!';
          copy.title = 'Copy unavailable; select text';
          copy.setAttribute('aria-label', 'Copy unavailable; select story text');
        }
      });
      detailRow.append(details, copy);
      row.append(banner, heading, text, history, detailRow);
      whales.append(row);
    }
    sections.push(whales);
  }
  const early = typeof earlySection === 'function' && earlySection(levelCard.coin);
  if (early) sections.push(early);
  cardElement().replaceChildren(title, now, ...body, ...sections);
  cardElement().hidden = false;
  positionKeyLevelCard();
}
function refreshKeyLevelCard() {
  if (levelCard.coin && levelCard.element && !levelCard.element.hidden
    && !levelCard.pinned && !levelCard.element.matches(':hover')) drawKeyLevelCard();
}
async function showKeyLevelCard(row, pinned) {
  const coin = row?.dataset.coin, item = latestItems.get(coin);
  if (!item) return;
  if (levelCard.coin === coin && !levelCard.element?.hidden) {
    levelCard.pinned ||= pinned;
    resetKeyLevelCardIdleTimer();
    return;
  }
  const request = ++levelCard.request;
  Object.assign(levelCard, { coin, pinned, row, levels: [], loading: true, whales: null });
  resetKeyLevelCardIdleTimer();
  drawKeyLevelCard();
  loadKeyLevels(levelIds(item)).then(levels => {
    if (levelCard.request !== request) return;
    Object.assign(levelCard, { levels, loading: false });
    drawKeyLevelCard();
  });
  try {
    const whales = await loadWhales();
    if (levelCard.request !== request || whales.session.start !== whaleSession().start) return;
    levelCard.whales = whales;
  } catch (error) {
    console.warn('Whale data unavailable', error);
    if (levelCard.request !== request) return;
  }
  drawKeyLevelCard();
}
async function refreshWhaleSession() {
  if (typeof loadWhales !== 'function' || document.visibilityState === 'hidden') return;
  if (levelCard.whales?.session && levelCard.whales.session.start !== whaleSession().start) {
    levelCard.whales = null;
    if (levelCard.coin && levelCard.element && !levelCard.element.hidden) drawKeyLevelCard();
  }
  try {
    const snapshot = await loadWhales();
    if (snapshot.session.start !== whaleSession().start || !levelCard.coin || levelCard.whales === snapshot) return;
    levelCard.whales = snapshot;
    if (levelCard.element && !levelCard.element.hidden) drawKeyLevelCard();
  } catch (error) { console.warn('Session trader scan unavailable; retrying', error); }
}
const tickerRows = $('#ticker-rows');
tickerRows.addEventListener('mouseover', event => { const row = event.target.closest?.('.ticker-trigger')?.closest('tr'); if (row && !levelCard.pinned) showKeyLevelCard(row, false); });
tickerRows.addEventListener('pointermove', event => { if (levelCard.coin && event.target.closest?.('.ticker-trigger')) resetKeyLevelCardIdleTimer(); });
tickerRows.addEventListener('pointerdown', event => { if (levelCard.coin && event.target.closest?.('.ticker-trigger')) resetKeyLevelCardIdleTimer(); });
tickerRows.addEventListener('focusin', event => { const row = event.target.closest?.('.ticker-trigger')?.closest('tr'); if (row) showKeyLevelCard(row, true); });
tickerRows.addEventListener('click', event => {
  const row = event.target.closest?.('.ticker-trigger')?.closest('tr');
  if (!row) return;
  showKeyLevelCard(row, true);
});
document.addEventListener('click', event => { if (levelCard.coin && !event.target.closest?.('.ticker-trigger, #key-levels-card')) hideKeyLevelCard(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape') hideKeyLevelCard(); });
if (typeof window !== 'undefined') window.addEventListener('scroll', () => { if (levelCard.coin && levelCard.row?.isConnected) positionKeyLevelCard(); }, { passive: true });
function updateClock() {
  $('#clock').textContent = `${new Intl.DateTimeFormat('en', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date())} UTC`;
  if (typeof whaleSession === 'function') $('#market-session').textContent = `${whaleSession().name.toUpperCase()} SESSION`;
}
updateClock();
refreshMarkets();
refreshWhaleSession();
startLivePrices();
setInterval(updateClock, 1000);
setInterval(() => { if (document.visibilityState !== 'hidden') renderMarkets(); }, 15000);
setInterval(() => { if (document.visibilityState !== 'hidden') refreshMarkets(); }, REFRESH_MS);
setInterval(refreshWhaleSession, MINUTE_MS);
setInterval(() => { if (document.visibilityState !== 'hidden') liveReconnects.forEach(reconnect => { if (reconnect.silentMs() > 45000) reconnect(); }); }, 15000);
let marketResumeTimer;
document.addEventListener('visibilitychange', () => {
  clearTimeout(marketResumeTimer);
  if (document.visibilityState !== 'visible') { marketSuspended = true; return; }
  marketResumeTimer = setTimeout(() => {
    if (document.visibilityState !== 'visible') return;
    liveReconnects.forEach(reconnect => { if (reconnect.silentMs() > 15000) reconnect(); });
    marketSuspended = false;
    refreshMarkets();
    refreshWhaleSession();
  }, 500);
});
