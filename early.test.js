'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { findEarlyWallets } = require('./early.js');

test('only sizable, profitable positions built before a non-recap headline are flagged', () => {
  const hour = 3600000, now = 100 * hour, news = now - hour;
  const fill = (time, side = 'B', startPosition = 0, sz = 1000) =>
    ({ coin: 'SOL', dir: side === 'B' ? 'Open Long' : 'Open Short', side, startPosition, sz, px: 100, time });
  const wallets = [
    { address: 'early', fills: [fill(news - 2 * hour)] },
    { address: 'late', fills: [fill(news + 60000)] },
    { address: 'dust', fills: [fill(news - hour, 'B', 0, 1)] },
    { address: 'wrong-way', fills: [fill(news - hour, 'A')] },
    { address: 'closing-short', fills: [fill(news - hour, 'B', -5000)] }
  ];
  const events = [{ coin: 'SOL', title: 'Solana ETF approved', time: news }];
  const found = findEarlyWallets(wallets, events, new Map([['SOL', 105]]), now);
  assert.deepEqual(found.get('SOL').map(match => match.address), ['early']);
  assert.equal(found.get('SOL')[0].leadMs, 2 * hour);
  const recap = [{ ...events[0], title: 'Why Solana jumped today' }];
  assert.equal(findEarlyWallets(wallets, recap, new Map([['SOL', 105]]), now).size, 0);
});
