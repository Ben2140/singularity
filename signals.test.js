'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { scoreSignal, settleSignals } = require('./signals.js');

const candles = step => Array.from({ length: 60 }, (_, i) => ({ close: 100 + (i > 44 ? (i - 44) * step : i % 2 * 0.01), volume: i >= 55 ? 20 : 10 }));

test('pressure needs agreeing ticks, liquidations and headlines to make a call', () => {
  const up = scoreSignal({ candles: candles(0.2), liquidations: [{ side: 'SHORT', notional: 300000 }], headlines: ['BTC ETF inflows surge'] });
  assert.equal(up.direction, 'PUMP');
  assert.equal(scoreSignal({ candles: candles(-0.2), liquidations: [{ side: 'LONG', notional: 300000 }], headlines: ['Exchange hack'] }).direction, 'DUMP');
  assert.equal(scoreSignal({ candles: candles(0), headlines: ['BTC ETF inflows surge'] }).direction, null, 'news alone is not enough');
  assert.equal(scoreSignal({ candles: candles(0.2).slice(0, 20) }), null);
});

test('calls are scored once after 15 minutes and stale calls are dropped', () => {
  const now = 100 * 60000;
  const call = (coin, minutes, direction = 'PUMP') => ({ coin, direction, price: 100, time: now - minutes * 60000 });
  const state = settleSignals({ hits: 0, total: 0, open: [call('WIN', 16), call('MISS', 16, 'DUMP'), call('EARLY', 5), call('STALE', 40)] },
    new Map([['WIN', 101], ['MISS', 101], ['EARLY', 101], ['STALE', 101]]), now);
  assert.equal(state.hits, 1);
  assert.equal(state.total, 2);
  assert.deepEqual(state.open.map(item => item.coin), ['EARLY']);
});

test('ticker calls show the score out of 100 and emphasize only active rows', () => {
  const classes = new Set(), children = [];
  const row = {
    dataset: { coin: 'BTC' },
    classList: { toggle(name, active) { active ? classes.add(name) : classes.delete(name); } },
    children: [{ querySelector(selector) { return children.find(item => !item.removed && item.className.includes(selector.slice(1))) || null; },
      append(item) { children.push(item); } }]
  };
  const record = {};
  const document = {
    querySelectorAll: selector => selector === '#ticker-rows tr' ? [row] : [],
    querySelector: selector => selector === '#signal-record' ? record : null,
    createElement: () => ({ className: '', textContent: '', remove() { this.removed = true; } })
  };
  const context = vm.createContext({ document, setTimeout() {}, setInterval() {} });
  vm.runInContext(fs.readFileSync(require.resolve('./signals.js'), 'utf8'), context);
  vm.runInContext("renderSignals([{coin: 'BTC', direction: 'PUMP', score: 0.75, reasons: ['rising']}], {hits: 3, total: 4})", context);
  assert.equal(children[0].textContent, '▲ 75/100');
  assert.ok(classes.has('signal-row'));
  assert.ok(classes.has('signal-pump'));
  assert.match(record.textContent, /75%/);
  vm.runInContext("renderSignals([], {hits: 3, total: 4})", context);
  assert.ok(children[0].removed);
  assert.equal(classes.size, 0);
});
