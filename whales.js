'use strict';

const WHALE_LEADERBOARD = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard';
const WHALE_INFO = 'https://api.hyperliquid.xyz/info';
const WHALE_SAMPLE_LIMIT = 15;
const WHALE_TTL = 5 * 60000;
const WHALE_LEADERBOARD_TTL = 30 * 60000;
const WHALE_FAILURE_TTL = 60000;
let whaleCache = null;
let whaleLeaderboardCache = null;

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
function loadWhaleLeaderboard() {
  if (whaleLeaderboardCache && Date.now() - whaleLeaderboardCache.time < WHALE_LEADERBOARD_TTL) return whaleLeaderboardCache.promise;
  const entry = { time: Date.now() };
  entry.promise = (async () => {
    const data = await whaleJSON(WHALE_LEADERBOARD);
    const rows = Array.isArray(data) ? data : data?.leaderboardRows || data?.rows;
    if (!Array.isArray(rows) || !rows.length) throw new Error('Leaderboard has no account rows');
    const candidates = whaleCandidates(rows);
    if (!candidates.length) throw new Error('Leaderboard has no profitable daily or weekly accounts');
    return { candidates, time: Date.now() };
  })().catch(error => {
    if (whaleLeaderboardCache === entry) whaleLeaderboardCache = null;
    throw error;
  });
  whaleLeaderboardCache = entry;
  return entry.promise;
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
            value: whaleNumber(position.positionValue), pnl: whaleNumber(position.unrealizedPnl)
          }));
        accounts.push({ ...candidate, positions });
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
  if (whaleCache && Date.now() - whaleCache.time < (whaleCache.failed ? WHALE_FAILURE_TTL : WHALE_TTL)) return whaleCache.promise;
  const entry = { time: Date.now() };
  entry.promise = loadWhaleSample().catch(error => {
    entry.failed = true;
    entry.time = Date.now();
    throw error;
  });
  whaleCache = entry;
  return entry.promise;
}
function findWhale(sample, coin, period) {
  const candidates = sample.accounts.filter(account => account[period] > 0)
    .map(account => ({ ...account, position: account.positions.find(position => position.coin === coin) }))
    .filter(account => account.position);
  return candidates.sort((a, b) => b[period] - a[period])[0] || null;
}
function whaleMoney(value) {
  return value === null ? 'unavailable' : `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}
function whaleStory(whale, period, time, leaderboardTime = time) {
  const position = whale.position;
  const size = Math.abs(position.size).toLocaleString('en-US', { maximumFractionDigits: 6 });
  return `$${position.coin} · ${period === 'day' ? 'Daily' : 'Weekly'} profitable wallet (sampled Hyperliquid leaderboard): ${whale.address} holds ${size} ${position.coin} ${position.size > 0 ? 'LONG' : 'SHORT'} (${whaleMoney(position.value)} position value; ${whaleMoney(position.pnl)} unrealized PnL). Account ${period === 'day' ? 'daily' : 'weekly'} PnL: ${whaleMoney(whale[period])} (leaderboard checked ${new Date(leaderboardTime).toISOString()}). Position snapshot: ${new Date(time).toISOString()}. https://app.hyperliquid.xyz/explorer/address/${whale.address}`;
}

if (typeof module !== 'undefined') module.exports = { whaleCandidates, findWhale, whaleStory, loadWhales };
