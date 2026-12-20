'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { whaleCandidates, findWhale, whaleStory } = require('./whales.js');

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
    { address: address(3), day: 999, week: 999, positions: [{ coin: 'ETH', size: 1 }] }
  ] };
  assert.equal(findWhale(sample, 'BTC', 'day').address, address(1));
  assert.equal(findWhale(sample, 'BTC', 'week').address, address(2));
  assert.equal(findWhale(sample, 'SOL', 'day'), null);
  const story = whaleStory(findWhale(sample, 'BTC', 'week'), 'week', Date.UTC(2026, 0, 1));
  assert.match(story, /with \$300 in weekly account PnL on Hyperliquid/);
  assert.match(story, /short position of 3 \$BTC \(\$750\) and has an unrealized profit of \$25/);
  assert.match(story, /2026-01-01T00:00:00.000Z/);
  assert.ok(story.includes(address(2)));
  assert.ok(story.includes(`https://arkm.com/explorer/address/${address(2)}`));
  assert.ok(story.includes('https://hyperdash.com/join/benanh'));
});

test('whale stories describe losses, entry prices and missing values without inventing history', () => {
  const trader = { address: address(5), day: 14400000, position: { coin: 'UNI', size: 648485, value: 3860000, pnl: -950000, entry: 5.95 } };
  const story = whaleStory(trader, 'day', Date.UTC(2026, 0, 2), Date.UTC(2026, 0, 1));
  assert.match(story, /\$14\.4M in daily account PnL/);
  assert.match(story, /long position of 648,485 \$UNI \(\$3\.86M\) and has an unrealized loss of \$950K/);
  assert.match(story, /Average entry price: \$5\.95/);
  assert.match(story, /Position snapshot: 2026-01-02T00:00:00.000Z. Leaderboard checked: 2026-01-01T00:00:00.000Z/);
  assert.doesNotMatch(story, /bought|sold|capitulated/);
  const missing = whaleStory({ ...trader, position: { coin: 'UNI', size: -0.00000001, value: null, pnl: null, entry: null } }, 'day', Date.UTC(2026, 0, 2));
  assert.match(missing, /short position of 0\.00000001 \$UNI/);
  assert.doesNotMatch(missing, /unrealized|Average entry|unavailable/);
  const zero = whaleStory({ ...trader, position: { ...trader.position, pnl: 0 } }, 'day', Date.UTC(2026, 0, 2));
  assert.match(zero, /no unrealized profit or loss/);
});

test('whale account failures are labeled and concurrent requests share a cached sample', async () => {
  let calls = 0, leaderboardCalls = 0;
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
      return { ok: true, json: async () => ({ assetPositions: [{ position: { coin: 'BTC', szi: '2', positionValue: '100', unrealizedPnl: '3', entryPx: '45.1234' } }] }) };
    },
    AbortSignal, console: { warn() {} }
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
  vm.runInContext('whaleCache.time -= WHALE_TTL + 1', context);
  const refreshed = await context.loadWhales();
  assert.equal(leaderboardCalls, 1, 'position refresh reuses the larger leaderboard download');
  assert.equal(calls, 5);
  assert.equal(refreshed.leaderboardTime, sample.leaderboardTime);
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
