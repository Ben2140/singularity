'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({ console });
vm.runInContext(fs.readFileSync(require.resolve('./risk.js'), 'utf8'), context);
const createRiskScanner = vm.runInContext('createRiskScanner', context);
const account = `0x${'a'.repeat(40)}`;
const second = `0x${'b'.repeat(40)}`;
const position = (size, liquidationPrice, coin = 'BTC') => ({
  assetPositions: [{ position: { coin, szi: String(size), liquidationPx: liquidationPrice } }]
});

test('samples near-risk positions without duplicate scans, stale marks or false alerts', async () => {
  let time = 100000;
  const alerts = [], statuses = [], requested = [];
  let snapshot = position(-2, '101');
  const scanner = createRiskScanner({
    now: () => time, onAlert: (alert) => alerts.push(alert), onStatus: (status) => statuses.push(status),
    fetchState: async (address) => { requested.push(address); return snapshot; }
  });
  scanner.reset('BTC');
  scanner.setMark(100);
  scanner.addUsers([account, account, 'invalid']);
  await scanner.tick();
  assert.equal(requested.length, 1);
  assert.equal(alerts[0].side, 'SHORT');
  assert.equal(alerts[0].notional, 200);
  assert.match(statuses.at(-1), /1\.00%/);
  scanner.addUsers([account, second]);
  await scanner.tick();
  assert.equal(requested.length, 1);
  time += 5000;
  snapshot = position(1, '90');
  await scanner.tick();
  assert.equal(alerts.length, 1);
  time += 60000;
  scanner.addUsers([account]);
  await scanner.tick();
  assert.equal(requested.length, 2);
  assert.doesNotMatch(statuses.at(-1), /Sampled SHORT/);
  scanner.setMark(100);
  snapshot = position(1, null);
  await scanner.tick();
  assert.equal(alerts.length, 1);
});

test('ignores a pending account response after a market change', async () => {
  let finish;
  const alerts = [];
  const scanner = createRiskScanner({
    now: () => 100000, onAlert: (value) => alerts.push(value), onStatus() {},
    fetchState: () => new Promise((resolve) => { finish = resolve; })
  });
  scanner.reset('BTC');
  scanner.setMark(100);
  scanner.addUsers([account]);
  const request = scanner.tick();
  scanner.reset('ETH');
  scanner.setMark(100);
  finish(position(1, '99'));
  await request;
  assert.equal(alerts.length, 0);
});

test('prioritizes accounts from larger trades and samples at most once per second', async () => {
  let time = 100000;
  const requested = [];
  const scanner = createRiskScanner({
    now: () => time, onAlert() {}, onStatus() {},
    fetchState: async address => { requested.push(address); return position(1, '90'); }
  });
  scanner.reset('BTC');
  scanner.setMark(100);
  scanner.addUsers([account], 100);
  scanner.addUsers([second], 100000);
  scanner.addUsers([account], 200000);
  await scanner.tick();
  await scanner.tick();
  assert.deepEqual(requested, [account]);
  time += 1000;
  await scanner.tick();
  assert.deepEqual(requested, [account, second]);
});

test('alerts when a recent snapshot becomes imminent on a price update, but not after it expires', async () => {
  let time = 100000;
  const alerts = [];
  const scanner = createRiskScanner({
    now: () => time, onAlert: alert => alerts.push(alert), onStatus() {},
    fetchState: async () => position(-1000, '103')
  });
  scanner.reset('BTC');
  scanner.setMark(100);
  scanner.addUsers([account]);
  await scanner.tick();
  assert.equal(alerts.length, 0);
  time += 5000;
  scanner.setMark(102);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].snapshotTime, 100000);
  assert.equal(alerts[0].notional, 102000);
  scanner.setMark(102.5);
  assert.equal(alerts.length, 1, 'repeated price updates do not duplicate the alert');
  time += 60000;
  scanner.setMark(102);
  assert.equal(alerts.length, 1, 'expired snapshots cannot generate alerts');
});

test('suppressed positions can alert when a key level becomes available', async () => {
  let time = 100000, nearLevel = false;
  const alerts = [];
  const scanner = createRiskScanner({
    now: () => time, onAlert: alert => alerts.push(alert), onStatus() {},
    shouldAlert: () => nearLevel,
    fetchState: async () => position(-1000, '101')
  });
  scanner.reset('BTC');
  scanner.setMark(100);
  scanner.addUsers([account]);
  await scanner.tick();
  assert.equal(alerts.length, 0);
  nearLevel = true;
  time += 1000;
  scanner.setMark(100);
  assert.equal(alerts.length, 1, 'a filtered alert must not consume the cooldown');
});
