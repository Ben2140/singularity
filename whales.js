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
function findWhale(sample, coin, period) {
  const candidates = sample.accounts.filter(account => account[period] > 0)
    .map(account => ({ ...account, position: account.positions.find(position => position.coin === coin) }))
    .filter(account => account.position && account.position.pnl > 0);
  return candidates.sort((a, b) => b.position.pnl - a.position.pnl || b[period] - a[period] || a.address.localeCompare(b.address))[0] || null;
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
function whaleStoryParts(whale, period, time, leaderboardTime = time) {
  const position = whale.position;
  const size = Math.abs(position.size).toLocaleString('en-US', { maximumFractionDigits: 12 });
  const accountPnl = whaleMoney(whale[period]);
  const value = whaleMoney(position.value);
  const entry = position.entry > 0 ? `$${position.entry.toLocaleString('en-US', { maximumFractionDigits: 12 })}` : null;
  const liquidation = position.liquidation > 0 ? `$${position.liquidation.toLocaleString('en-US', { maximumFractionDigits: 12 })}` : null;
  const pnl = whaleMoney(position.pnl);
  const address = `${whale.address.slice(0, 8)}...${whale.address.slice(-5)}`;
  const variant = (Math.floor(time / 3600000) + parseInt(whale.address.slice(-4), 16) + (period === 'week' ? 1 : 0)) % 3;
  const window = period === 'day' ? 'daily' : 'weekly';
  const performance = accountPnl ? [
    ` recorded ${accountPnl} in ${window} account PnL on Hyperliquid.`,
    ` posted ${accountPnl} in ${window} Hyperliquid account PnL.`,
    ` has ${accountPnl} in ${window} account PnL on Hyperliquid.`
  ][variant] : ' holds an open position on Hyperliquid.';
  const leverage = position.leverage > 0 ? `${position.leverage}x ` : '';
  const positionValue = value ? ` (${value})` : '';
  const positionPnl = pnl ? position.pnl > 0 ? `, with ${pnl} in unrealized profit`
    : position.pnl < 0 ? `, with ${pnl} in unrealized loss` : ', with $0 unrealized PnL' : '';
  const positionText = [
    `At the snapshot, the wallet held a ${leverage}${position.size > 0 ? 'long' : 'short'} of ${size} $${position.coin}${positionValue}${positionPnl}.`,
    `Its position at the snapshot was a ${leverage}${position.size > 0 ? 'long' : 'short'} on ${size} $${position.coin}${positionValue}${positionPnl}.`,
    `At the snapshot, the trader held ${size} $${position.coin}${positionValue} in a ${leverage}${position.size > 0 ? 'long' : 'short'}${positionPnl}.`
  ][variant];
  const details = [entry && `Average entry: ${entry}`, liquidation && `Estimated liquidation: ${liquidation}`].filter(Boolean).join('\n');
  const session = whaleSession(time);
  const times = `${session.name} session snapshot: ${new Date(time).toISOString()}\nLeaderboard checked: ${new Date(leaderboardTime).toISOString()}\nPositions and PnL may have changed; not a copy recommendation.`;
  const walletUrl = `https://arkm.com/explorer/address/${whale.address}`;
  const referralUrl = 'https://hyperdash.com/join/benanh';
  return { address, performance, positionText, details, times, walletUrl, referralUrl };
}
function whaleStory(whale, period, time, leaderboardTime = time) {
  const { address, performance, positionText, details, times, walletUrl, referralUrl } = whaleStoryParts(whale, period, time, leaderboardTime);
  return ['SMART TRADERS', `Smart trader ${address}${performance}`, positionText, details, times,
    `Wallet: ${walletUrl}\nHyperdash referral: ${referralUrl}`].filter(Boolean).join('\n\n');
}

if (typeof module !== 'undefined') module.exports = { whaleSession, whaleCandidates, findWhale, whaleStoryParts, whaleStory, loadWhales };
