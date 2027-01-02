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
// One headline and three sentences per voice: wallets in a scan get different voices, so no two read alike.
// Each row: headline, period-PnL line, other-window line, position line, open-PnL clause.
const WHALE_VOICES = [
  ['Green-screen operator', (v, w) => `${w} account PnL reads ${v}`, (o, w) => `${w} tally alongside: ${o}`, (s, p) => `${s} book shows ${p}`, r => `, carrying ${r} open`],
  ['Tape rider', (v, w) => `riding a ${v} ${w} account result`, (o, w) => `the ${w} tape says ${o}`, (s, p) => `${s} positioning: ${p}`, r => `; the open trade marks ${r}`],
  ['Conviction desk', (v, w) => `${v} on the ${w} account scoreboard`, (o, w) => `stretch to the ${w} view and it is ${o}`, (s, p) => `${s} finds this desk in ${p}`, r => ` with ${r} still unrealized`],
  ['Momentum hunter', (v, w) => `hunted down ${v} in ${w} account PnL`, (o, w) => `${w} comparison: ${o}`, (s, p) => `On the ${s.toLowerCase()} radar sits ${p}`, r => `, now ${r} on paper`],
  ['Quiet compounder', (v, w) => `quietly sits at ${v} for ${w} account PnL`, (o, w) => `for context, ${w} stands at ${o}`, (s, p) => `${s} holdings include ${p}`, r => ` — floating result ${r}`],
  ['Scoreboard climber', (v, w) => `climbs the ${w} board at ${v}`, (o, w) => `its ${w} column shows ${o}`, (s, p) => `Caught during the ${s.toLowerCase()}: ${p}`, r => `, worth ${r} before exit`],
  ['Liquidity stalker', (v, w) => `stalked out ${v} across the ${w} window`, (o, w) => `over the ${w} window: ${o}`, (s, p) => `${s} exposure is ${p}`, r => `; mark-to-market ${r}`],
  ['Breakout specialist', (v, w) => `breaks out with ${v} of ${w} account PnL`, (o, w) => `${w} follow-through sits at ${o}`, (s, p) => `${s} setup on file: ${p}`, r => `, showing ${r} so far`],
  ['High-water chaser', (v, w) => `chasing new highs with ${v} ${w}`, (o, w) => `the ${w} mark is ${o}`, (s, p) => `${s} snapshot has it running ${p}`, r => ` at ${r} open PnL`],
  ['Order-book veteran', (v, w) => `logs ${v} in ${w} account PnL`, (o, w) => `ledger for the ${w} span: ${o}`, (s, p) => `${s} ledger lists ${p}`, r => `, paper result ${r}`],
  ['Trend surfer', (v, w) => `surfing a ${w} wave worth ${v}`, (o, w) => `zoom to ${w}: ${o}`, (s, p) => `${s} wave being ridden: ${p}`, r => `, currently ${r}`],
  ['Sharp-money signal', (v, w) => `flashes ${v} on ${w} account PnL`, (o, w) => `second signal, ${w}: ${o}`, (s, p) => `${s} flags ${p}`, r => ` sitting on ${r}`],
  ['Pit-boss performance', (v, w) => `runs the floor with ${v} ${w}`, (o, w) => `floor count for ${w}: ${o}`, (s, p) => `${s} chips are on ${p}`, r => `, table shows ${r}`],
  ['Alpha in motion', (v, w) => `has ${w} account PnL at ${v}`, (o, w) => `meanwhile ${w} prints ${o}`, (s, p) => `${s} motion detected in ${p}`, r => ` that stands ${r}`],
  ['Precision player', (v, w) => `dials in ${v} for the ${w} stretch`, (o, w) => `${w} calibration: ${o}`, (s, p) => `${s} crosshairs: ${p}`, r => `, scoring ${r} unbooked`],
  ['Heavy-hitter alert', (v, w) => `swings a ${v} ${w} account number`, (o, w) => `the other swing, ${w}: ${o}`, (s, p) => `${s} heavy bat: ${p}`, r => `, ${r} in the air`],
  ['Cycle reader', (v, w) => `reads the cycle to ${v} in ${w} PnL`, (o, w) => `longer lens or shorter, ${w} is ${o}`, (s, p) => `${s} read of the book: ${p}`, r => `, unclosed at ${r}`],
  ['Edge seeker', (v, w) => `finds an edge worth ${v} ${w}`, (o, w) => `edge check on ${w}: ${o}`, (s, p) => `${s} edge is expressed as ${p}`, r => ` (open result ${r})`],
  ['Night-shift conviction', (v, w) => `clocks ${v} of ${w} account PnL`, (o, w) => `timesheet for ${w}: ${o}`, (s, p) => `${s} shift is spent in ${p}`, r => `, the meter reading ${r}`],
  ['Standout streak watch', (v, w) => `posts a ${w} figure of ${v}`, (o, w) => `also on record, ${w} ${o}`, (s, p) => `${s} watchlist entry: ${p}`, r => `, unrealized tally ${r}`],
  ['Macro mover', (v, w) => `moves the needle by ${v} ${w}`, (o, w) => `needle on ${w}: ${o}`, (s, p) => `${s} macro bet: ${p}`, r => ` up against entry by ${r}`],
  ['Patient sniper', (v, w) => `waits, then shows ${v} ${w}`, (o, w) => `patience report, ${w}: ${o}`, (s, p) => `${s} scope is fixed on ${p}`, r => `, target value so far ${r}`],
  ['Size with purpose', (v, w) => `puts ${v} beside its ${w} name`, (o, w) => `beside its ${w} name too: ${o}`, (s, p) => `${s} size on display: ${p}`, r => `, open ledger ${r}`],
  ['Market navigator', (v, w) => `charts a ${w} course to ${v}`, (o, w) => `${w} bearing: ${o}`, (s, p) => `${s} course heading: ${p}`, r => `, distance gained ${r}`],
  ['Flow follower', (v, w) => `follows the flow to ${v} in ${w} terms`, (o, w) => `flow in ${w} terms: ${o}`, (s, p) => `${s} flow leads into ${p}`, r => `, float at ${r}`],
  ['Leaderboard regular', (v, w) => `turns up on the ${w} leaderboard with ${v}`, (o, w) => `the ${w} leaderboard has it at ${o}`, (s, p) => `${s} regular seat: ${p}`, r => `, seat value ${r}`],
  ['Volatility farmer', (v, w) => `harvests ${v} of ${w} account PnL`, (o, w) => `${w} harvest: ${o}`, (s, p) => `${s} field is planted with ${p}`, r => `, unharvested ${r}`],
  ['Playmaker', (v, w) => `makes the ${w} play count: ${v}`, (o, w) => `${w} box score: ${o}`, (s, p) => `${s} play on the board: ${p}`, r => `, live score ${r}`],
  ['Risk architect', (v, w) => `builds ${v} in ${w} account PnL`, (o, w) => `blueprint for ${w}: ${o}`, (s, p) => `${s} structure: ${p}`, r => `, standing at ${r}`],
  ['Pace setter', (v, w) => `sets a ${w} pace of ${v}`, (o, w) => `pace over ${w}: ${o}`, (s, p) => `${s} pace car is ${p}`, r => `, lap gain ${r}`]
];
// Distinct for every wallet in a scan (up to 30), and changes from one market session to the next.
function whaleVoice(address, accounts, time) {
  const sorted = (accounts || []).map(account => account.address.toLowerCase()).sort();
  const index = sorted.indexOf(address.toLowerCase());
  const date = new Date(time);
  const session = ['Asia', 'Europe', 'US'].indexOf(whaleSession(date.getTime()).name);
  const ordinal = Math.floor(date.getTime() / 86400000) * 3 + session;
  return ((index < 0 ? parseInt(address.slice(-6), 16) : index) + ordinal) % WHALE_VOICES.length;
}
function whaleStoryParts(whale, period, time, session, voice = whaleVoice(whale.address, null, time)) {
  const position = whale.position;
  const size = Math.abs(position.size).toLocaleString('en-US', { maximumFractionDigits: 12 });
  const value = whaleMoney(position.value);
  const entry = whalePrice(position.entry);
  const liquidation = whalePrice(position.liquidation);
  const address = `${whale.address.slice(0, 8)}...${whale.address.slice(-5)}`;
  const [headline, lead, other, holding, result] = WHALE_VOICES[voice];
  const window = period === 'day' ? 'daily' : 'weekly';
  const otherPeriod = period === 'day' ? 'week' : 'day';
  let performance = ' holds an open position on Hyperliquid.';
  if (Number.isFinite(whale[period])) {
    const sentence = lead(whaleSigned(whale[period]), window);
    performance = ` — ${sentence}.`;
  }
  if (Number.isFinite(whale[otherPeriod])) {
    const sentence = other(whaleSigned(whale[otherPeriod]), otherPeriod === 'day' ? 'daily' : 'weekly');
    performance += ` ${sentence[0].toUpperCase()}${sentence.slice(1)}.`;
  }
  const leverage = position.leverage > 0 ? `${position.leverage}x ` : '';
  const holdingText = `${size} $${position.coin}${value ? ` (${value})` : ''}, ${leverage}${position.size > 0 ? 'long' : 'short'}`;
  const label = ['Asia', 'Europe', 'US'].includes(session) ? `${session} session` : 'Latest scan';
  const positionText = `${holding(label, holdingText)}${Number.isFinite(position.pnl) ? result(whaleSigned(position.pnl)) : ''}.`;
  const buffer = entry && liquidation && (position.size > 0 ? position.entry - position.liquidation
    : position.liquidation - position.entry) / position.entry * 100;
  const flag = buffer > 0 && buffer <= 5 ? ` · liquidation ${buffer < 0.01 ? 'under 0.01' : Number(buffer.toFixed(2))}% from entry`
    : position.leverage >= 10 ? ` · ${position.leverage}x risk` : '';
  const storyLead = `${headline}${flag}`;
  const details = [entry && `Average entry: ${entry}`, liquidation && `Estimated liquidation: ${liquidation}`].filter(Boolean).join('\n');
  const profileUrl = `https://hyperdash.com/address/${whale.address}?ref=cr2140`;
  return { address, storyLead, performance, positionText, details, profileUrl };
}
function whaleStory(whale, period, time, session, voice) {
  const { address, storyLead, performance, positionText, details } = whaleStoryParts(whale, period, time, session, voice);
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
  const sessions = new Map();
  let net = 0, takers = 0;
  for (const fill of recent) {
    const result = fill.pnl - fill.fee;
    net += result;
    if (fill.crossed) takers++;
    const day = new Date(fill.time).toISOString().slice(5, 10);
    days.set(day, (days.get(day) || 0) + result);
    coins.set(fill.coin, (coins.get(fill.coin) || 0) + result);
    const session = whaleSession(fill.time).name;
    sessions.set(session, (sessions.get(session) || 0) + result);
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
  const lines = [[`Playbook: ${bias}${style}`, execution, hold !== null && `median hold ${whaleHoldText(hold)}`].filter(Boolean).join(' · ')];
  if (closed.length) {
    const wins = closed.filter(order => order.result > 0).length;
    const top = [...coins].filter(([, value]) => value !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
    lines.push(`Last ${WHALE_HISTORY_DAYS} days: ${closed.length} closing orders, ${Math.round(wins / closed.length * 100)}% winners, ${whaleSigned(net)} realized after fees.`);
    if (top.length) lines.push(`Biggest swings: ${top.map(([name, value]) => `$${name} ${whaleSigned(value)}`).join(', ')}.`);
    const sorted = [...closed].sort((a, b) => b.result - a.result), best = sorted[0], worst = sorted.at(-1);
    lines.push([best.result > 0 && `Best close ${whaleSigned(best.result)} on $${best.coin}`,
      worst.result < 0 && `worst ${whaleSigned(worst.result)} on $${worst.coin}`].filter(Boolean).join('; '));
  } else lines.push(`No closes in the last ${WHALE_HISTORY_DAYS} days: this wallet has been building or holding.`);
  const traded = ['Asia', 'Europe', 'US'].filter(name => sessions.has(name));
  const strongest = traded.filter(name => sessions.get(name) > 0).sort((a, b) => sessions.get(b) - sessions.get(a))[0];
  lines.push(`By session: ${traded.map(name => `${name} ${whaleSigned(sessions.get(name))}`).join(' → ')}${strongest ? ` · strongest: ${strongest}` : ''}`);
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

if (typeof module !== 'undefined') module.exports = { whaleSession, whaleCandidates, findWhale, findWhaleStories, whaleStoryParts, whaleStory, whaleVoice, loadWhales, whalePnlLine, whaleHistory };
