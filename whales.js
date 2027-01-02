'use strict';

const WHALE_LEADERBOARD = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard';
const WHALE_INFO = 'https://api.hyperliquid.xyz/info';
const WHALE_SAMPLE_LIMIT = 15;
const WHALE_FAILURE_TTL = 60000;
const WHALE_CACHE_KEY = 'wickbreaker-whale-session-v1';
let whaleCache = null;

function whaleSession(now = Date.now()) {
  const date = new Date(now), hour = date.getUTCHours();
  const start = hour >= 14 ? 14 : hour >= 8 ? 8 : 0;
  return { name: start === 14 ? 'US' : start === 8 ? 'Europe' : 'Asia',
    start: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), start) };
}

function whaleNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function whalePerformance(row, period) {
  const windows = row.windowPerformances;
  const value = Array.isArray(windows) ? windows.find(entry => Array.isArray(entry) && entry[0] === period)?.[1] : windows?.[period];
  return whaleNumber(value?.pnl);
}
function whaleCandidates(rows) {
  const selected = new Map();
  for (const period of ['day', 'week']) {
    const ranked = rows.map(row => ({
      address: row.ethAddress || row.account || row.user || row.address,
      day: whalePerformance(row, 'day'),
      week: whalePerformance(row, 'week')
    })).filter(row => typeof row.address === 'string' && /^0x[a-f\d]{40}$/i.test(row.address) && row[period] > 0)
      .sort((a, b) => b[period] - a[period]).slice(0, WHALE_SAMPLE_LIMIT);
    for (const row of ranked) {
      const key = row.address.toLowerCase();
      if (!selected.has(key)) selected.set(key, row);
    }
  }
  return [...selected.values()];
}
async function whaleJSON(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(url === WHALE_LEADERBOARD ? 60000 : 15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
async function loadWhaleLeaderboard() {
  const data = await whaleJSON(WHALE_LEADERBOARD);
  const rows = Array.isArray(data) ? data : data?.leaderboardRows || data?.rows;
  if (!Array.isArray(rows) || !rows.length) throw new Error('Leaderboard has no account rows');
  const candidates = whaleCandidates(rows);
  if (!candidates.length) throw new Error('Leaderboard has no profitable daily or weekly accounts');
  return { candidates, time: Date.now() };
}
async function loadWhaleSample() {
  const { candidates, time: leaderboardTime } = await loadWhaleLeaderboard();
  const accounts = [];
  let cursor = 0, failures = 0;
  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
    while (cursor < candidates.length) {
      const candidate = candidates[cursor++];
      try {
        const state = await whaleJSON(WHALE_INFO, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'clearinghouseState', user: candidate.address })
        });
        if (!Array.isArray(state?.assetPositions)) throw new Error('Unexpected account response');
        const positions = state.assetPositions.map(item => item?.position).filter(position =>
          typeof position?.coin === 'string' && whaleNumber(position.szi) !== null && whaleNumber(position.szi) !== 0)
          .map(position => ({
            coin: position.coin, size: whaleNumber(position.szi),
            value: whaleNumber(position.positionValue), pnl: whaleNumber(position.unrealizedPnl),
            entry: whaleNumber(position.entryPx), liquidation: whaleNumber(position.liquidationPx),
            leverage: whaleNumber(position.leverage?.value)
          }));
        accounts.push({ ...candidate, positions, snapshotTime: Date.now() });
      } catch (error) {
        failures++;
        console.warn('Whale account unavailable', error);
      }
    }
  }));
  if (failures === candidates.length) throw new Error('All sampled account requests failed');
  return { accounts, partial: failures > 0, time: Date.now(), leaderboardTime };
}
function loadWhales() {
  const session = whaleSession();
  if (whaleCache && whaleCache.start === session.start
    && (!whaleCache.failed || Date.now() - whaleCache.time < WHALE_FAILURE_TTL)) return whaleCache.promise;
  const cached = typeof feedCache !== 'undefined' ? feedCache.read(WHALE_CACHE_KEY) : null;
  if (validWhaleSnapshot(cached, session)) {
    whaleCache = { start: session.start, promise: Promise.resolve(cached) };
    return whaleCache.promise;
  }
  const entry = { start: session.start, time: Date.now() };
  entry.promise = loadWhaleSample().then(sample => {
    if (whaleSession().start !== session.start) throw new Error('Market session changed during scan');
    const snapshot = { ...sample, session };
    if (typeof feedCache !== 'undefined') feedCache.write(WHALE_CACHE_KEY, snapshot);
    return snapshot;
  }).catch(error => {
    entry.failed = true;
    entry.time = Date.now();
    throw error;
  });
  whaleCache = entry;
  return entry.promise;
}
function validWhaleSnapshot(sample, session) {
  if (!sample || sample.session?.start !== session.start || sample.session?.name !== session.name
    || !Number.isFinite(sample.time) || sample.time < session.start || sample.time > Date.now()
    || !Number.isFinite(sample.leaderboardTime) || sample.leaderboardTime < session.start
    || sample.leaderboardTime > sample.time || typeof sample.partial !== 'boolean'
    || !Array.isArray(sample.accounts) || sample.accounts.length > 2 * WHALE_SAMPLE_LIMIT) return false;
  return sample.accounts.every(account => typeof account?.address === 'string' && /^0x[a-f\d]{40}$/i.test(account.address)
    && [account.day, account.week].every(value => value === null || Number.isFinite(value))
    && Number.isFinite(account.snapshotTime) && account.snapshotTime >= session.start && account.snapshotTime <= sample.time
    && Array.isArray(account.positions) && account.positions.every(position =>
      typeof position?.coin === 'string' && Number.isFinite(position.size)
      && [position.value, position.pnl, position.entry, position.liquidation, position.leverage]
        .every(value => value === null || Number.isFinite(value))));
}
function findWhale(sample, coin, period, excludedAddress = '') {
  const candidates = sample.accounts.filter(account => account[period] > 0 && account.address.toLowerCase() !== excludedAddress.toLowerCase())
    .map(account => ({ ...account, position: account.positions.find(position => position.coin === coin) }))
    .filter(account => account.position && account.position.pnl > 0);
  const otherPeriod = period === 'day' ? 'week' : 'day';
  return candidates.sort((a, b) => Number(b[otherPeriod] > 0) - Number(a[otherPeriod] > 0)
    || b.position.pnl - a.position.pnl || b[period] - a[period] || a.address.localeCompare(b.address))[0] || null;
}
function findWhaleStories(sample, coin) {
  let day = findWhale(sample, coin, 'day');
  let week = findWhale(sample, coin, 'week', day?.address);
  if (day && !week) {
    const bestWeek = findWhale(sample, coin, 'week');
    const otherDay = bestWeek && findWhale(sample, coin, 'day', bestWeek.address);
    if (otherDay) { day = otherDay; week = bestWeek; }
  }
  return [{ period: 'day', whale: day }, { period: 'week', whale: week }].filter(match => match.whale);
}
function whaleMoney(value) {
  if (!Number.isFinite(value)) return null;
  const magnitude = Math.abs(value);
  const number = magnitude >= 1000000
    ? `${(magnitude / 1000000).toLocaleString('en-US', { maximumFractionDigits: 2 })}M`
    : magnitude >= 1000 ? `${(magnitude / 1000).toLocaleString('en-US', { maximumFractionDigits: 2 })}K`
      : magnitude.toLocaleString('en-US', { maximumFractionDigits: magnitude < 1 ? 12 : 2 });
  return `$${number}`;
}
function whalePrice(value) {
  if (!(value > 0)) return null;
  return `$${value.toLocaleString('en-US', value < 1 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 2 })}`;
}
function whaleStoryParts(whale, period, time, session) {
  const position = whale.position;
  const size = Math.abs(position.size).toLocaleString('en-US', { maximumFractionDigits: 12 });
  const accountPnl = whaleMoney(whale[period]);
  const value = whaleMoney(position.value);
  const entry = whalePrice(position.entry);
  const liquidation = whalePrice(position.liquidation);
  const pnl = whaleMoney(position.pnl);
  const address = `${whale.address.slice(0, 8)}...${whale.address.slice(-5)}`;
  const variant = (Math.floor(time / 3600000) + parseInt(whale.address.slice(-4), 16) + (period === 'week' ? 1 : 0)) % 3;
  const window = period === 'day' ? 'daily' : 'weekly';
  let performance = accountPnl ? [
    ` shows ${accountPnl} in account-wide ${window} PnL in this leaderboard sample.`,
    ` stands out in this scan with ${accountPnl} in account-wide ${window} PnL.`,
    ` put up ${accountPnl} in account-wide ${window} PnL, making this wallet a sampled leaderboard standout.`
  ][variant] : ' holds an open position on Hyperliquid.';
  const otherPeriod = period === 'day' ? 'week' : 'day';
  const otherPnl = whaleMoney(whale[otherPeriod]);
  if (otherPnl) {
    const otherWindow = otherPeriod === 'day' ? 'daily' : 'weekly';
    const sign = whale[otherPeriod] > 0 ? '+' : whale[otherPeriod] < 0 ? '-' : '';
    if (whale[otherPeriod] > 0 && whale[period] > 0) {
      performance += ` The other window is green too: ${otherWindow} account PnL ${sign}${otherPnl}.`;
    } else if (whale[otherPeriod] < 0) {
      performance += ` A useful counterpoint: ${otherWindow} account PnL is ${sign}${otherPnl}.`;
    } else {
      performance += ` Its ${otherWindow} account PnL was ${sign}${otherPnl}.`;
    }
  }
  const leverage = position.leverage > 0 ? `${position.leverage}x ` : '';
  const positionValue = value ? ` (${value})` : '';
  const positionPnl = pnl ? position.pnl > 0 ? `, with ${pnl} in unrealized profit`
    : position.pnl < 0 ? `, with ${pnl} in unrealized loss` : ', with $0 unrealized PnL' : '';
  const side = position.size > 0 ? 'long' : 'short';
  const snapshotSession = ['Asia', 'Europe', 'US'].includes(session) ? session : 'current';
  const snapshot = ['Asia', 'Europe', 'US'].includes(session) ? `${session} session snapshot` : 'snapshot';
  let positionText = [
    `${snapshot}: ${size} $${position.coin}${positionValue} on the ${leverage}${side} side${positionPnl}.`,
    `${snapshot} catches a ${side} position of ${size} $${position.coin}${positionValue}${leverage ? ` at ${leverage.trim()} leverage` : ''}${positionPnl}.`,
    `Position snapshot (${snapshotSession} session): ${leverage}${side} ${size} $${position.coin}${positionValue}${positionPnl}.`
  ][variant];
  const share = position.value > 0 && Number.isFinite(position.pnl) ? Math.abs(position.pnl) / position.value * 100 : null;
  if (Number.isFinite(share) && position.pnl !== 0) {
    const formattedShare = share > 0 && share < 0.01 ? 'less than 0.01' : share.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const context = position.pnl < 0 ? 'The position is underwater'
      : share >= 1 ? 'The open trade is carrying a sizable unrealized gain' : 'The open trade is in profit, though the gain is small relative to its size';
    positionText += ` ${context}: ${formattedShare}% of position value, not account return.`;
  }
  if (position.leverage >= 10) {
    positionText += ` Risk flag: ${position.leverage}x leverage magnifies gains and losses against margin.`;
  }
  if (position.value >= 1000000) {
    positionText += ` Scale matters: ${value} notional is open exposure, not a realized trade.`;
  } else if (position.pnl > 0 && share >= 1) {
    positionText += ` The unrealized gain is meaningful relative to this position's notional, but could change with the market.`;
  } else if (position.pnl > 0 && Number.isFinite(share)) {
    positionText += ' The account-wide leaderboard PnL may reflect more than this position.';
  }
  if (position.entry > 0 && position.liquidation > 0) {
    const bufferPct = position.size > 0 && position.liquidation < position.entry
      ? (position.entry - position.liquidation) / position.entry * 100
      : position.size < 0 && position.liquidation > position.entry
        ? (position.liquidation - position.entry) / position.entry * 100 : null;
    if (Number.isFinite(bufferPct)) {
      const buffer = bufferPct < 0.01 ? 'less than 0.01' : bufferPct.toLocaleString('en-US', { maximumFractionDigits: 2 });
      positionText += bufferPct <= 5
        ? ` Tight estimated liquidation buffer: ${buffer}% from entry.`
        : ` Estimated liquidation sits ${buffer}% from entry.`;
    }
  }
  const liquidationBuffer = position.entry > 0 && position.liquidation > 0
    ? position.size > 0 && position.liquidation < position.entry
      ? (position.entry - position.liquidation) / position.entry * 100
      : position.size < 0 && position.liquidation > position.entry
        ? (position.liquidation - position.entry) / position.entry * 100 : null
    : null;
  const storyLead = position.leverage >= 10 || Number.isFinite(liquidationBuffer) && liquidationBuffer <= 5 ? 'Risk watch'
    : position.pnl < 0 ? 'Open-position caution' : position.pnl >= 1000000 ? 'Seven-figure open gain'
      : position.value >= 10000000 ? 'Large-position watch'
        : whale.day > 0 && whale.week > 0 ? 'Two-window standout' : 'Leaderboard standout';
  const details = [entry && `Average entry: ${entry}`, liquidation && `Estimated liquidation: ${liquidation}`].filter(Boolean).join('\n');
  const profileUrl = `https://hyperdash.com/address/${whale.address}?ref=cr2140`;
  return { address, storyLead, performance, positionText, details, profileUrl };
}
function whaleStory(whale, period, time, session) {
  const { address, storyLead, performance, positionText, details } = whaleStoryParts(whale, period, time, session);
  return [`${storyLead} ${address}${performance}`, positionText, details].filter(Boolean).join('\n\n');
}

const WHALE_HISTORY_DAYS = 7;
const WHALE_FILL_CAP = 2000;
const WHALE_HISTORY_TTL = 5 * 60000;
const whaleHistories = new Map();

function whaleSigned(value) {
  return `${value > 0 ? '+' : value < 0 ? '-' : ''}${whaleMoney(value)}`;
}
function whalePnlLine(whale) {
  return [['Daily', whale.day], ['Weekly', whale.week]].filter(([, value]) => Number.isFinite(value))
    .map(([label, value]) => `${label} PnL ${whaleSigned(value)}`).join(' · ');
}
function whaleHoldText(ms) {
  if (ms < 3600000) return `${Math.max(1, Math.round(ms / 60000))}m`;
  if (ms < 86400000) return `${Number((ms / 3600000).toFixed(1))}h`;
  return `${Number((ms / 86400000).toFixed(1))}d`;
}
// Turns public perp fills into a short description of how the wallet has been trading.
function whaleHistory(fills, coin, now = Date.now()) {
  const since = now - WHALE_HISTORY_DAYS * 86400000;
  const perps = fills.filter(fill => typeof fill?.coin === 'string' && !fill.coin.startsWith('@') && !fill.coin.includes('/')
    && /Long|Short/.test(fill.dir) && Number.isFinite(Number(fill.time)))
    .map(fill => ({ ...fill, time: Number(fill.time), pnl: Number(fill.closedPnl) || 0, fee: Number(fill.fee) || 0 }))
    .sort((a, b) => a.time - b.time);
  const recent = perps.filter(fill => fill.time >= since && fill.time <= now);
  if (!recent.length) return `No perp fills in the last ${WHALE_HISTORY_DAYS} days: the open position is the whole story.`;
  const orders = new Map(), coins = new Map(), days = new Map(), opened = new Map(), holds = [];
  let net = 0, takers = 0;
  for (const fill of recent) {
    const result = fill.pnl - fill.fee;
    net += result;
    if (fill.crossed) takers++;
    const day = new Date(fill.time).toISOString().slice(5, 10);
    days.set(day, (days.get(day) || 0) + result);
    coins.set(fill.coin, (coins.get(fill.coin) || 0) + result);
    if (/Close|>/.test(fill.dir)) {
      const key = `${fill.coin}:${fill.oid ?? fill.time}`;
      const order = orders.get(key) || { coin: fill.coin, result: 0, long: /^(Close Long|Long >)/.test(fill.dir) };
      order.result += result;
      orders.set(key, order);
    }
    // Hold time is only known for positions both opened and closed inside the window.
    const before = Number(fill.startPosition), size = Number(fill.sz) * (fill.side === 'B' ? 1 : -1);
    if (!Number.isFinite(before) || !Number.isFinite(size)) continue;
    const after = before + size, flat = 1e-9 * Math.max(1, Math.abs(size));
    if (opened.has(fill.coin) && (Math.abs(after) <= flat || before * after < 0)) {
      holds.push(fill.time - opened.get(fill.coin));
      opened.delete(fill.coin);
    }
    if (Math.abs(after) > flat && (Math.abs(before) <= flat || before * after < 0)) opened.set(fill.coin, fill.time);
  }
  const closed = [...orders.values()];
  holds.sort((a, b) => a - b);
  const hold = holds.length ? holds[Math.floor(holds.length / 2)] : null;
  const longs = closed.filter(order => order.long).length;
  const bias = !closed.length ? '' : longs / closed.length >= 0.7 ? 'long-biased ' : longs / closed.length <= 0.3 ? 'short-biased ' : 'two-sided ';
  const style = hold === null ? 'trader' : hold < 3600000 ? 'scalper' : hold < 86400000 ? 'intraday trader' : 'swing trader';
  const taker = takers / recent.length;
  const execution = taker >= 0.7 ? 'mostly crosses the spread' : taker <= 0.3 ? 'mostly waits with resting orders' : 'mixes market and resting orders';
  const lines = [`Playbook: ${bias}${style} that ${execution}${hold === null ? '' : `, median hold ${whaleHoldText(hold)}`}.`];
  if (closed.length) {
    const wins = closed.filter(order => order.result > 0).length;
    const top = [...coins].filter(([, value]) => value !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
    lines.push(`Last ${WHALE_HISTORY_DAYS} days: ${closed.length} closing orders, ${Math.round(wins / closed.length * 100)}% winners, ${whaleSigned(net)} realized after fees.`);
    if (top.length) lines.push(`Biggest swings: ${top.map(([name, value]) => `$${name} ${whaleSigned(value)}`).join(', ')}.`);
    const sorted = [...closed].sort((a, b) => b.result - a.result), best = sorted[0], worst = sorted.at(-1);
    lines.push([best.result > 0 && `Best close ${whaleSigned(best.result)} on $${best.coin}`,
      worst.result < 0 && `worst ${whaleSigned(worst.result)} on $${worst.coin}`].filter(Boolean).join('; '));
  } else lines.push(`No closes in the last ${WHALE_HISTORY_DAYS} days: this wallet has been building or holding.`);
  lines.push(`Daily realized (UTC): ${[...days].map(([day, value]) => `${day} ${whaleSigned(value)}`).join(' · ')}`);
  const last = recent.filter(fill => fill.coin === coin).at(-1);
  if (last) lines.push(`Latest $${coin} move: ${last.dir.toLowerCase()} at ${whalePrice(Number(last.px))}, ${whaleHoldText(now - last.time)} ago.`);
  if (fills.length >= WHALE_FILL_CAP && perps[0].time > since) lines.push('Very active wallet: only its latest 2,000 fills are covered.');
  return lines.filter(Boolean).join('\n');
}
// Returns cached fills (null after a failure), or undefined when a request is needed.
function whaleFills(address) {
  const entry = whaleHistories.get(address);
  return entry && Date.now() - entry.time < WHALE_HISTORY_TTL ? entry.fills : undefined;
}
function loadWhaleFills(address) {
  const entry = whaleHistories.get(address);
  if (entry && Date.now() - entry.time < WHALE_HISTORY_TTL) return entry.promise;
  const next = { time: Date.now() };
  next.promise = whaleJSON(WHALE_INFO, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'userFills', user: address, aggregateByTime: true })
  }).then(fills => {
    if (!Array.isArray(fills)) throw new Error('Unexpected fills response');
    return fills;
  }).catch(error => {
    console.warn('Trading history unavailable', error);
    return null;
  }).then(fills => (next.fills = fills));
  whaleHistories.set(address, next);
  if (whaleHistories.size > 60) whaleHistories.delete(whaleHistories.keys().next().value);
  return next.promise;
}

if (typeof module !== 'undefined') module.exports = { whaleSession, whaleCandidates, findWhale, findWhaleStories, whaleStoryParts, whaleStory, loadWhales, whalePnlLine, whaleHistory };
