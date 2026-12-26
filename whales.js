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
    ` recorded ${accountPnl} in ${window} account PnL on Hyperliquid.`,
    ` stands out with ${accountPnl} in ${window} account PnL on Hyperliquid.`,
    ` posted ${accountPnl} in ${window} Hyperliquid account PnL.`
  ][variant] : ' holds an open position on Hyperliquid.';
  const otherPeriod = period === 'day' ? 'week' : 'day';
  const otherPnl = whaleMoney(whale[otherPeriod]);
  if (otherPnl) {
    const otherWindow = otherPeriod === 'day' ? 'daily' : 'weekly';
    const sign = whale[otherPeriod] > 0 ? '+' : whale[otherPeriod] < 0 ? '-' : '';
    if (whale[otherPeriod] > 0 && whale[period] > 0) {
      performance += ` Both windows are positive: ${otherWindow} account PnL was ${sign}${otherPnl}.`;
    } else if (whale[otherPeriod] < 0) {
      performance += ` The ${otherWindow} window tells a different story, at ${sign}${otherPnl} account PnL.`;
    } else {
      performance += ` Its ${otherWindow} account PnL was ${sign}${otherPnl}.`;
    }
  }
  const leverage = position.leverage > 0 ? `${position.leverage}x ` : '';
  const positionValue = value ? ` (${value})` : '';
  const positionPnl = pnl ? position.pnl > 0 ? `, with ${pnl} in unrealized profit`
    : position.pnl < 0 ? `, with ${pnl} in unrealized loss` : ', with $0 unrealized PnL' : '';
  const side = position.size > 0 ? 'long' : 'short';
  const snapshot = ['Asia', 'Europe', 'US'].includes(session) ? `${session} session snapshot` : 'snapshot';
  let positionText = [
    `At the ${snapshot}, the wallet's ${leverage}${side} position was ${size} $${position.coin}${positionValue}${positionPnl}.`,
    `In the ${snapshot}, the trader held ${size} $${position.coin}${positionValue} as a ${side}${leverage ? ` at ${leverage.trim()} leverage` : ''}${positionPnl}.`,
    `At the ${snapshot} — position watch: ${size} $${position.coin}${positionValue} · ${leverage}${side}${positionPnl}.`
  ][variant];
  const share = position.value > 0 && Number.isFinite(position.pnl) ? Math.abs(position.pnl) / position.value * 100 : null;
  if (Number.isFinite(share) && position.pnl !== 0) {
    const formattedShare = share > 0 && share < 0.01 ? 'less than 0.01' : share.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const context = position.pnl < 0 ? 'The position is underwater'
      : share >= 1 ? 'The open trade is carrying a sizable unrealized gain' : 'The open trade is in profit, though the gain is small relative to its size';
    positionText += ` ${context}: ${formattedShare}% of position value, not account return.`;
  }
  if (position.leverage >= 10) {
    positionText += ' High leverage magnifies gains and losses relative to margin.';
  } else if (position.value >= 1000000) {
    positionText += ` The ${value} notional makes this a large open position, not a realized trade.`;
  }
  const details = [entry && `Average entry: ${entry}`, liquidation && `Estimated liquidation: ${liquidation}`].filter(Boolean).join('\n');
  const referralUrl = 'https://hyperdash.com/join/benanh';
  const profileUrl = `https://hyperdash.com/address/${whale.address}`;
  return { address, performance, positionText, details, profileUrl, referralUrl };
}
function whaleStory(whale, period, time, session) {
  const { address, performance, positionText, details } = whaleStoryParts(whale, period, time, session);
  return [`Smart trader ${address}${performance}`, positionText, details].filter(Boolean).join('\n\n');
}

if (typeof module !== 'undefined') module.exports = { whaleSession, whaleCandidates, findWhale, findWhaleStories, whaleStoryParts, whaleStory, loadWhales };
