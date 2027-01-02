'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { whaleSession, whaleCandidates, findWhale, findWhaleStories, whaleStory, whaleHistory } = require('./whales.js');

test('trading history summarizes recent closes, hold time and daily results', () => {
  const now = Date.UTC(2025, 0, 8, 12), hour = 3600000;
  const fill = (coin, hoursAgo, dir, side, startPosition, sz, closedPnl = 0, oid = hoursAgo) =>
    ({ coin, time: now - hoursAgo * hour, dir, side, startPosition: String(startPosition), sz: String(sz), px: '100', closedPnl: String(closedPnl), fee: '1', oid, crossed: true });
  const text = whaleHistory([
    fill('ETH', 30, 'Open Long', 'B', 0, 2),
    fill('ETH', 28, 'Close Long', 'A', 2, 1, 51, 7),
    fill('ETH', 28, 'Close Long', 'A', 1, 1, 51, 7),
    fill('BTC', 5, 'Open Short', 'A', 0, 1),
    fill('BTC', 3, 'Close Short', 'B', -1, 1, -20),
    fill('OLD', 300, 'Close Long', 'A', 1, 1, 999),
    { ...fill('@107', 2, 'Buy', 'B', 0, 1, 999) }
  ], 'BTC', now);
  assert.match(text, /intraday trader that mostly crosses the spread, median hold 2h/);
  assert.match(text, /2 closing orders, 50% winners, \+\$77 realized after fees/, 'split fills count as one order');
  assert.match(text, /Best close \+\$100 on \$ETH; worst -\$21 on \$BTC/);
  assert.match(text, /Latest \$BTC move: close short at \$100, 3h ago/);
  assert.doesNotMatch(text, /OLD|999|@107/);
  assert.match(whaleHistory([], 'BTC', now), /No perp fills in the last 7 days/);
});

const address = number => `0x${number.toString(16).padStart(40, '0')}`;
const row = (number, day, week) => ({
  ethAddress: address(number),
  windowPerformances: [['day', { pnl: String(day) }], ['week', { pnl: String(week) }]]
});

test('whale sample uses the most profitable daily and weekly leaderboard accounts', () => {
  const rows = Array.from({ length: 20 }, (_, index) => row(index + 1, 20 - index, index + 1));
  rows.push({ ethAddress: 'invalid', windowPerformances: [['day', { pnl: '99999' }]] });
  const candidates = whaleCandidates(rows);
  assert.equal(candidates.length, 20, 'overlapping daily and weekly top 15 accounts are sampled once');
  assert.ok(candidates.every(candidate => /^0x[0-9a-f]{40}$/.test(candidate.address)));
  const sample = { accounts: [
    { address: address(1), day: 100, week: 40, positions: [{ coin: 'BTC', size: 2, value: 500, pnl: -10 }] },
    { address: address(2), day: 50, week: 300, positions: [{ coin: 'BTC', size: -3, value: 750, pnl: 25 }] },
    { address: address(3), day: 999, week: 999, positions: [{ coin: 'ETH', size: 1, pnl: 80 }] },
    { address: address(4), day: 10000, week: 10000, positions: [{ coin: 'BTC', size: 1, pnl: 1 }, { coin: 'ETH', size: 1, pnl: 2 }] }
  ] };
  assert.equal(findWhale(sample, 'BTC', 'day').address, address(2), 'profitable position outranks higher account PnL with a losing position');
  assert.equal(findWhale(sample, 'BTC', 'week').address, address(2));
  assert.equal(findWhale(sample, 'ETH', 'day').address, address(3), 'each ticker ranks its own profitable position');
  assert.equal(findWhale(sample, 'SOL', 'day'), null);
  assert.equal(findWhale({ accounts: [sample.accounts[0]] }, 'BTC', 'day'), null, 'losing positions are not highlighted');
  const story = whaleStory(findWhale(sample, 'BTC', 'week'), 'week', Date.UTC(2026, 0, 1));
  assert.match(story, /\$300 in account-wide weekly PnL/);
  assert.match(story, /short/);
  assert.match(story, /3 \$BTC \(\$750\).*?\$25 in unrealized profit/);
  assert.doesNotMatch(story, /Leaderboard checked:|2026-01-01T/);
  assert.ok(story.includes('0x000000...00002'));
  assert.doesNotMatch(story, /arkm\.com/);
  assert.doesNotMatch(story, /Hyperdash referral:/);
});

test('daily and weekly stories select distinct matching profitable wallets', () => {
  const account = (number, day, week, pnl) => ({ address: address(number), day, week, positions: [{ coin: 'BTC', size: 1, pnl }] });
  const shared = account(1, 100, 100, 20);
  assert.deepEqual(findWhaleStories({ accounts: [shared] }, 'BTC').map(item => item.whale.address), [address(1)]);
  assert.deepEqual(findWhaleStories({ accounts: [shared, account(2, 0, 50, 10)] }, 'BTC').map(item => item.whale.address), [address(1), address(2)]);
  assert.deepEqual(findWhaleStories({ accounts: [shared, account(2, 50, 0, 10)] }, 'BTC').map(item => item.whale.address), [address(2), address(1)]);
  assert.deepEqual(findWhaleStories({ accounts: [account(1, 0, 100, 20)] }, 'BTC').map(item => item.period), ['week']);
  assert.deepEqual(findWhaleStories({ accounts: [shared] }, 'ETH'), []);
  const mixedCase = { ...shared, address: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd' };
  const duplicateCase = { ...mixedCase, address: `0x${mixedCase.address.slice(2).toUpperCase()}` };
  assert.equal(findWhaleStories({ accounts: [mixedCase, duplicateCase] }, 'BTC').length, 1);
});

test('matching wallets profitable in both leaderboard windows are preferred without excluding other winners', () => {
  const sample = { accounts: [
    { address: address(1), day: 100, week: -1, positions: [{ coin: 'BTC', size: 1, pnl: 100 }] },
    { address: address(2), day: 10, week: 20, positions: [{ coin: 'BTC', size: -1, pnl: 5 }] },
    { address: address(3), day: 0, week: 40, positions: [{ coin: 'BTC', size: 1, pnl: 50 }] }
  ] };
  assert.equal(findWhale(sample, 'BTC', 'day').address, address(2));
  assert.equal(findWhale(sample, 'BTC', 'week').address, address(2));
  assert.deepEqual(findWhaleStories(sample, 'BTC').map(item => item.whale.address), [address(2), address(3)]);
  assert.equal(findWhale({ accounts: [sample.accounts[0]] }, 'BTC', 'day').address, address(1));
});

test('stories use the other account window and position-specific context without claiming consistency', () => {
  const trader = { address: address(6), day: 500, week: 1200,
    position: { coin: 'BTC', size: 2, value: 1000, pnl: 100 } };
  const positive = whaleStory(trader, 'day', 0);
  assert.match(positive, /other window is green too: weekly account PnL \+\$1\.2K/);
  assert.match(positive, /sizable unrealized gain: 10% of position value, not account return/);
  assert.doesNotMatch(positive, /consistent|session profit/i);
  const loss = whaleStory({ ...trader, week: -200, position: { ...trader.position, pnl: -25 } }, 'day', 0);
  assert.match(loss, /counterpoint: weekly account PnL is -\$200/);
  assert.match(loss, /position is underwater: 2\.5% of position value/);
  const missing = whaleStory({ ...trader, week: null, position: { ...trader.position, pnl: null } }, 'day', 0);
  assert.doesNotMatch(missing, /weekly account|of position value/);
  const modest = whaleStory({ ...trader, position: { ...trader.position, pnl: 0.001 } }, 'day', 0);
  assert.match(modest, /gain is small relative to its size: less than 0\.01%/);
  assert.match(modest, /may reflect more than this position/);
  const largeGain = whaleStory({ ...trader, position: { ...trader.position, value: 5000000, pnl: 1000000 } }, 'day', 0, 'US');
  assert.match(largeGain, /^Seven-figure open gain/);
  assert.match(largeGain, /unrealized profit/);
  const largePosition = whaleStory({ ...trader, position: { ...trader.position, value: 10000000 } }, 'day', 0, 'Europe');
  assert.match(largePosition, /^Large-position watch/);
});

test('whale stories describe losses, entry prices and missing values without inventing history', () => {
  const trader = { address: address(5), day: 14400000, position: { coin: 'UNI', size: 648485, value: 3860000, pnl: -950000, entry: 5.95, liquidation: 4.12, leverage: 20 } };
  const story = whaleStory(trader, 'day', Date.UTC(2026, 0, 2), Date.UTC(2026, 0, 1));
  assert.match(story, /\$14\.4M in account-wide daily PnL/);
  assert.match(story, /648,485 \$UNI \(\$3\.86M\)/);
  assert.match(story, /20x long/);
  assert.match(story, /\$950K in unrealized loss/);
  assert.match(story, /Average entry: \$5\.95/);
  assert.match(story, /Estimated liquidation: \$4\.12/);
  assert.doesNotMatch(story, /session snapshot:|Leaderboard checked:/);
  assert.doesNotMatch(story, /bought|sold|capitulated/);
  const missing = whaleStory({ ...trader, position: { coin: 'UNI', size: -0.00000001, value: null, pnl: null, entry: null } }, 'day', Date.UTC(2026, 0, 2));
  assert.match(missing, /0\.00000001 \$UNI/);
  assert.match(missing, /short/);
  assert.doesNotMatch(missing, /unrealized|Average entry|Estimated liquidation|unavailable/);
  const zero = whaleStory({ ...trader, position: { ...trader.position, pnl: 0 } }, 'day', Date.UTC(2026, 0, 2));
  assert.match(zero, /\$0 unrealized PnL/);
  const prices = whaleStory({ ...trader, position: { ...trader.position, entry: 55074.7, liquidation: 85995.9333312131 } }, 'day', Date.UTC(2026, 0, 2));
  assert.match(prices, /Average entry: \$55,074\.7\nEstimated liquidation: \$85,995\.93/);
  const tiny = whaleStory({ ...trader, position: { ...trader.position, entry: 0.00000001234567 } }, 'day', Date.UTC(2026, 0, 2));
  assert.match(tiny, /Average entry: \$0\.00000001235/);
});

test('story wording rotates hourly while facts and links remain stable', () => {
  const trader = { address: address(5), day: 1500000, week: 2000000,
    position: { coin: 'BTC', size: -4.6639, value: 217800, pnl: 238.32, entry: 46751, liquidation: 140940, leverage: 3 } };
  const start = Date.UTC(2026, 0, 1);
  for (const period of ['day', 'week']) {
    const stories = [0, 1, 2].map(hour => whaleStory(trader, period, start + hour * 3600000));
    assert.equal(new Set(stories.map(story => story.split('\n\n')[0])).size, 3);
    assert.equal(new Set(stories.map(story => story.split('\n\n')[1])).size, 3);
    stories.forEach(story => {
      assert.match(story, /^Two-window standout 0x000000\.\.\.00005/);
      assert.match(story, /account-wide .* PnL/);
      assert.match(story, /4\.6639 (?:\$BTC|tokens) \(\$217\.8K\)/);
      assert.match(story, /short/);
      assert.match(story, /3x/);
      assert.match(story, /\$238\.32 in unrealized profit/);
      assert.match(story, /Average entry: \$46,751\nEstimated liquidation: \$140,940/);
      assert.doesNotMatch(story, /arkm\.com|Hyperdash referral:|Leaderboard checked:|session snapshot:/);
      assert.doesNotMatch(story, /opened|closed|sold|deposited/);
    });
    assert.equal(whaleStory(trader, period, start), stories[0], 'redraws keep the same text');
  }
});

test('session stories distinguish scan context and adapt to the actual position', () => {
  const trader = { address: address(5), day: 10, week: 20,
    position: { coin: 'HYPE', size: 3, value: 2000000, pnl: 100, leverage: 3 } };
  for (const session of ['Asia', 'Europe', 'US']) {
    const story = whaleStory(trader, 'day', 0, session);
    assert.match(story, new RegExp(`${session} session snapshot|Position snapshot \\(${session} session\\)`));
    assert.match(story, /Scale matters: \$2M notional is open exposure, not a realized trade/);
    assert.doesNotMatch(story, /session profit|opened during|consistent/i);
  }
  const leveraged = whaleStory({ ...trader, position: { ...trader.position, leverage: 10 } }, 'day', 0, 'US');
  assert.match(leveraged, /Risk flag: 10x leverage magnifies gains and losses against margin/);
  assert.match(leveraged, /Scale matters: \$2M notional is open exposure/);
  const unknown = whaleStory(trader, 'day', 0, 'unknown');
  assert.doesNotMatch(unknown, /unknown session/);
  const narrow = whaleStory({ ...trader, position: { ...trader.position, value: 50000, entry: 100, liquidation: 97 } }, 'day', 0, 'Europe');
  assert.match(narrow, /Tight estimated liquidation buffer: 3% from entry/);
  assert.doesNotMatch(narrow, /held for|open for/i, 'position age is not available in snapshots');
});

test('session boundaries use UTC and roll over at midnight', () => {
  for (const [time, name, start] of [
    ['2026-12-21T07:59:59Z', 'Asia', '2026-12-21T00:00:00Z'],
    ['2026-12-21T08:00:00Z', 'Europe', '2026-12-21T08:00:00Z'],
    ['2026-12-21T14:00:00Z', 'US', '2026-12-21T14:00:00Z'],
    ['2026-12-22T00:00:00Z', 'Asia', '2026-12-22T00:00:00Z']
  ]) {
    assert.deepEqual(whaleSession(Date.parse(time)), { name, start: Date.parse(start) });
  }
});

test('session scans reuse cached data and refresh at the next boundary', async () => {
  let calls = 0, leaderboardCalls = 0;
  let now = Date.parse('2026-12-21T07:55:00Z');
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const saved = new Map(), feedCache = { read: key => saved.get(key), write: (key, value) => saved.set(key, JSON.parse(JSON.stringify(value))) };
  const context = vm.createContext({
    fetch: async (url, options) => {
      calls++;
      if (url.includes('leaderboard')) {
        assert.equal(url, 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard');
        leaderboardCalls++;
        return { ok: true, json: async () => ({ leaderboardRows: [row(1, 10, 4), row(2, 5, 9)] }) };
      }
      const user = JSON.parse(options.body).user;
      if (user === address(2)) return { ok: false, status: 429 };
      return { ok: true, json: async () => ({ assetPositions: [{ position: { coin: 'BTC', szi: '2', positionValue: '100', unrealizedPnl: '3', entryPx: '45.1234', liquidationPx: '20', leverage: { type: 'cross', value: 10 } } }] }) };
    },
    AbortSignal, Date: Clock, feedCache, console: { warn() {} }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./whales.js'), 'utf8'), context);
  const first = context.loadWhales(), second = context.loadWhales();
  assert.equal(first, second);
  const sample = await first;
  assert.equal(sample.partial, true);
  assert.equal(sample.accounts.length, 1);
  assert.equal(calls, 3);
  assert.equal(context.findWhale(sample, 'BTC', 'day').position.size, 2);
  assert.equal(context.findWhale(sample, 'BTC', 'day').position.entry, 45.1234);
  assert.equal(context.findWhale(sample, 'BTC', 'day').position.liquidation, 20);
  assert.equal(context.findWhale(sample, 'BTC', 'day').position.leverage, 10);
  now += 4 * 60000;
  assert.equal(await context.loadWhales(), sample);
  assert.equal(calls, 3, 'no repeat scan within a session');
  vm.runInContext('whaleCache = null', context);
  assert.equal((await context.loadWhales()).session.name, 'Asia', 'persisted same-session snapshot is restored');
  assert.equal(calls, 3);
  now += 2 * 60000;
  const refreshed = await context.loadWhales();
  assert.equal(refreshed.session.name, 'Europe');
  assert.equal(leaderboardCalls, 2);
  assert.equal(calls, 6, 'leaderboard and positions refresh at session change');
  assert.notEqual(refreshed.leaderboardTime, sample.leaderboardTime);
});

test('a scan finishing after a session change cannot overwrite the new snapshot', async () => {
  let now = Date.parse('2026-12-21T07:59:59Z'), release;
  const pending = new Promise(resolve => { release = resolve; });
  let requests = 0, saved;
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const context = vm.createContext({
    fetch: async url => {
      if (url.includes('leaderboard')) {
        requests++;
        if (requests === 1) await pending;
        return { ok: true, json: async () => ({ leaderboardRows: [row(1, 10, 4)] }) };
      }
      return { ok: true, json: async () => ({ assetPositions: [] }) };
    },
    Date: Clock, AbortSignal, console: { warn() {} },
    feedCache: { read: () => saved, write: (key, value) => { saved = value; } }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./whales.js'), 'utf8'), context);
  const old = context.loadWhales();
  now += 2000;
  const current = await context.loadWhales();
  assert.equal(current.session.name, 'Europe');
  release();
  await assert.rejects(old, /Market session changed/);
  assert.equal(saved.session.name, 'Europe');
  assert.equal(await context.loadWhales(), current);
});

test('failed whale requests retry after the cooldown', async () => {
  let calls = 0;
  const context = vm.createContext({
    fetch: async url => {
      calls++;
      assert.equal(url, 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard');
      return { ok: false, status: 503 };
    },
    AbortSignal, console: { warn() {} }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./whales.js'), 'utf8'), context);
  await assert.rejects(context.loadWhales(), /HTTP 503/);
  await assert.rejects(context.loadWhales(), /HTTP 503/);
  assert.equal(calls, 1);
  vm.runInContext('whaleCache.time -= WHALE_FAILURE_TTL + 1', context);
  await assert.rejects(context.loadWhales(), /HTTP 503/);
  assert.equal(calls, 2);
});
