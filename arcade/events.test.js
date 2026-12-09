'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyFill, createEventClassifier } = require('./events.js');

test('classifies liquidation, take profit, cut loss and open fills', () => {
  const base = { px: '100', sz: '1000' };
  assert.equal(classifyFill({ ...base, dir: 'Close Long', closedPnl: '5', liquidation: {} }).kind, 'LIQUIDATION');
  assert.equal(classifyFill({ ...base, dir: 'Close Long', closedPnl: '5' }).kind, 'PROFIT');
  assert.equal(classifyFill({ ...base, dir: 'Close Short', closedPnl: '-5' }).label, 'CUT LOSS SHORT');
  assert.equal(classifyFill({ ...base, dir: 'Open Long', closedPnl: '0' }).kind, 'OPEN');
  assert.equal(classifyFill({ ...base, dir: 'Buy', closedPnl: '0' }), null);
});

test('looks up the taker fill by tid and ignores small trades', async () => {
  const user = `0x${'b'.repeat(40)}`, events = [], asked = [];
  const c = createEventClassifier({
    fetchFills: async (u) => { asked.push(u); return [{ tid: 7, px: '100', sz: '1000', dir: 'Close Long', closedPnl: '9' }]; },
    onEvent: (e) => events.push(e), onStatus: () => {}
  });
  c.add({ tid: 6, side: 'B', price: 100, notional: 100, users: [user, user] });
  c.add({ tid: 7, side: 'A', price: 100, notional: 100000, time: 1, users: [`0x${'a'.repeat(40)}`, user] });
  await c.tick();
  assert.deepEqual(asked, [user]);
  assert.equal(events[0].kind, 'PROFIT');
});

test('emits public liquidation trades directly without a user-fill lookup', async () => {
  const user = `0x${'c'.repeat(40)}`, events = [];
  const c = createEventClassifier({
    fetchFills: async () => { throw new Error('liquidations should not require a fill lookup'); },
    onEvent: (event) => events.push(event), onStatus: () => {}
  });
  c.add({
    side: 'A', notional: 94610, price: 50242.39, time: 1,
    liquidation: { liquidatedUser: user }
  });
  assert.deepEqual(events, [{
    kind: 'LIQUIDATION', label: 'LIQUIDATED LONG', side: 'LONG',
    notional: 94610, points: 10, price: 50242.39, time: 1, user
  }]);
});
