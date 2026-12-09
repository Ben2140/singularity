'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyFill, createEventClassifier } = require('./events.js');

test('classifies take profit, cut loss and open fills', () => {
  const base = { px: '100', sz: '1000' };
  assert.equal(classifyFill({ ...base, dir: 'Close Long', closedPnl: '5' }).kind, 'PROFIT');
  assert.equal(classifyFill({ ...base, dir: 'Close Short', closedPnl: '-5' }).label, 'CUT LOSS SHORT');
  assert.equal(classifyFill({ ...base, dir: 'Open Long', closedPnl: '0' }).kind, 'OPEN');
  assert.equal(classifyFill({ ...base, dir: 'Buy', closedPnl: '0' }), null);
});

test('looks up the taker fill by tid and ignores small trades', async () => {
  const user = `0x${'b'.repeat(40)}`, events = [], asked = [];
  let clock = 10000;
  const c = createEventClassifier({
    now: () => clock,
    fetchFills: async (u) => { asked.push(u); return [{ coin: 'BTC', tid: 7, px: '100', sz: '1000', dir: 'Close Long', closedPnl: '9' }]; },
    onEvent: (e) => events.push(e), onStatus: () => {}
  });
  c.add({ tid: 6, side: 'B', price: 100, notional: 100, users: [user, user] });
  c.add({ coin: 'BTC', tid: 7, side: 'A', price: 100, notional: 100000, time: 1, users: [`0x${'a'.repeat(40)}`, user] });
  await c.tick();
  assert.deepEqual(asked, [user]);
  assert.equal(events.length, 0, 'wait for the counterparty fill before classifying');
  clock += 2000;
  await c.tick();
  assert.deepEqual(asked, [user, `0x${'a'.repeat(40)}`]);
  assert.equal(events[0].kind, 'PROFIT');
});

test('identifies the liquidated wallet and side from confirmed fills on either side', async () => {
  const buyer = `0x${'a'.repeat(40)}`, seller = `0x${'b'.repeat(40)}`, events = [];
  let clock = 10000, scenario = 0;
  const c = createEventClassifier({
    now: () => clock,
    fetchFills: async (user) => {
      if (scenario === 0) return [{ coin: 'BTC', tid: 1, px: '50242.39', sz: '2', side: 'A', dir: 'Close Long', liquidation: { liquidatedUser: seller }, time: 123 }];
      if (user === buyer) return [{ coin: 'ETH', tid: 2, px: '1475.10', sz: '40', side: 'B', dir: 'Open Long' }];
      return [{ coin: 'ETH', tid: 2, px: '1475.10', sz: '40', side: 'A', dir: 'Close Long', liquidation: { liquidatedUser: seller }, time: 456 }];
    },
    onEvent: (event) => events.push(event), onStatus: () => {}
  });
  c.add({ coin: 'BTC', tid: 1, side: 'A', price: 50242.39, notional: 100484.78, time: 1, users: [buyer, seller] });
  await c.tick();
  assert.equal(events[0].label, 'LIQUIDATED LONG');
  assert.equal(events[0].user, seller);
  assert.equal(events[0].time, 123);
  assert.equal(events[0].notional, 100484.78);
  scenario = 1; clock += 2000;
  c.add({ coin: 'ETH', tid: 2, side: 'B', price: 1475.1, notional: 59004, time: 2, users: [buyer, seller] });
  await c.tick();
  assert.equal(events.length, 1, 'do not emit a normal position event before checking the counterparty');
  clock += 2000; await c.tick();
  assert.equal(events.length, 2, 'emit only the confirmed liquidation');
  assert.equal(events[1].label, 'LIQUIDATED LONG');
  assert.equal(events[1].user, seller);
  assert.equal(events[1].coin, 'ETH');
  assert.equal(events[1].price, 1475.1);
});

test('uses the counterparty fill side to identify a liquidated short', async () => {
  const buyer = `0x${'a'.repeat(40)}`, seller = `0x${'b'.repeat(40)}`, events = [];
  const c = createEventClassifier({
    fetchFills: async () => [{ coin: 'BTC', tid: 3, px: '100', sz: '1000', side: 'A', dir: 'Open Short', liquidation: { liquidatedUser: buyer } }],
    onEvent: (event) => events.push(event), onStatus: () => {}
  });
  c.add({ coin: 'BTC', tid: 3, side: 'A', price: 100, notional: 100000, time: 1, users: [buyer, seller] });
  await c.tick();
  assert.equal(events[0].label, 'LIQUIDATED SHORT');
  assert.equal(events[0].user, buyer);
});

test('does not trust liquidation metadata on public trade prints', async () => {
  const events = [];
  const c = createEventClassifier({ fetchFills: async () => [], onEvent: (e) => events.push(e), onStatus: () => {} });
  c.add({ side: 'A', notional: 94610, liquidation: { liquidatedUser: `0x${'c'.repeat(40)}` } });
  await c.tick();
  assert.equal(events.length, 0);
});

test('reuses one account response for multiple queued confirmed liquidations', async () => {
  const buyer = `0x${'a'.repeat(40)}`, seller = `0x${'b'.repeat(40)}`, events = [], requests = [];
  const c = createEventClassifier({
    now: () => 10000,
    fetchFills: async (user) => {
      requests.push(user);
      return [1, 2, 3].map(tid => ({ coin: 'BTC', tid, px: '100', sz: '600', side: 'A', time: 1000 + tid, liquidation: { liquidatedUser: seller } }));
    },
    onEvent: (e) => events.push(e), onStatus() {}
  });
  for (const tid of [1, 2, 3]) c.add({ coin: 'BTC', tid, side: 'A', notional: 60000, time: 1000 + tid, users: [buyer, seller] });
  await c.tick();
  assert.deepEqual(requests, [seller]);
  assert.deepEqual(events.map(e => e.time).sort(), [1001, 1002, 1003]);
  assert.ok(events.every(e => e.kind === 'LIQUIDATION' && e.user === seller));
});

test('retries a failed account lookup instead of losing the trade', async () => {
  const user = `0x${'a'.repeat(40)}`, events = [], statuses = [];
  let time = 10000, requests = 0;
  const c = createEventClassifier({
    now: () => time,
    fetchFills: async () => {
      if (++requests === 1) throw Error('HTTP 429');
      return [{ coin: 'BTC', tid: 1, px: '100', sz: '600', side: 'A', liquidation: { liquidatedUser: user } }];
    },
    onEvent: e => events.push(e), onStatus: s => statuses.push(s)
  });
  c.add({ coin: 'BTC', tid: 1, side: 'A', notional: 60000, time: 1, users: [user, user] });
  await c.tick();
  assert.match(statuses.at(-1), /HTTP 429/);
  time += 30000;
  await c.tick();
  assert.equal(events[0].kind, 'LIQUIDATION');
});
