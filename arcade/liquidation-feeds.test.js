'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createExchangeLiquidationFeeds, parseLiquidationMessage } = require('./liquidation-feeds.js');

test('normalizes Bybit liquidation orders and ignores other selected markets', () => {
  const message = {
    topic: 'allLiquidation.BTCUSDT',
    data: [
      { T: 1000, s: 'BTCUSDT', S: 'Buy', v: '2', p: '50000' },
      { T: 1001, s: 'BTCUSDT', S: 'Sell', v: '1', p: '51000' }
    ]
  };
  const [long, short] = parseLiquidationMessage('Bybit', message, 'BTC');
  assert.deepEqual([long.exchange, long.coin, long.side, long.notional, long.time], ['Bybit', 'BTC', 'LONG', 100000, 1000]);
  assert.equal(short.side, 'SHORT');
  assert.deepEqual(parseLiquidationMessage('Bybit', message, 'ETH'), []);
});

test('normalizes Binance force orders and handles combined-stream messages', () => {
  const message = {
    stream: 'btcusdt@forceOrder',
    data: { e: 'forceOrder', E: 1200, o: { s: 'BTCUSDT', S: 'SELL', ap: '50000', z: '2', T: 1100 } }
  };
  const [liquidation] = parseLiquidationMessage('Binance', message, 'BTC');
  assert.deepEqual([liquidation.side, liquidation.notional, liquidation.time], ['LONG', 100000, 1100]);
  assert.deepEqual(parseLiquidationMessage('Binance', message, 'SOL'), []);
});

test('converts OKX contracts using the instrument contract value', () => {
  const message = {
    arg: { channel: 'liquidation-orders', instType: 'SWAP' },
    data: [{ instId: 'ETH-USDT-SWAP', details: [
      { posSide: 'short', side: 'buy', sz: '4', bkPx: '2500', ts: '1300' }
    ] }]
  };
  const [liquidation] = parseLiquidationMessage('OKX', message, 'ETH', 0.1);
  assert.deepEqual([liquidation.side, liquidation.quantity, liquidation.price, liquidation.time], ['SHORT', 4, 2500, 1300]);
  assert.equal(liquidation.notional, 1000);
  assert.equal(parseLiquidationMessage('OKX', message, 'ETH')[0].notional, undefined, 'never guess a missing contract value');
  message.data[0].instId = 'BTC-USDT-SWAP';
  message.data[0].details[0].sz = '6.97';
  message.data[0].details[0].bkPx = '47990';
  assert.ok(Math.abs(parseLiquidationMessage('OKX', message, 'BTC', 0.01)[0].notional - 3344.903) < 1e-8);
});

test('normalizes Bitget public aggregate liquidation events', () => {
  const message = {
    arg: { instType: 'usdt-futures', topic: 'liquidation' },
    ts: '1400',
    data: [{ symbol: 'SOLUSDT', side: 'buy', price: '100', amount: '25', ts: '1350' }]
  };
  const [liquidation] = parseLiquidationMessage('Bitget', message, 'SOL');
  assert.deepEqual([liquidation.side, liquidation.quantity, liquidation.notional, liquidation.time], ['LONG', 0.25, 25, 1350]);
  assert.deepEqual(parseLiquidationMessage('Bitget', message, 'BTC'), []);
});

test('ignores malformed and unrelated exchange messages', () => {
  assert.throws(() => parseLiquidationMessage('Bybit', '{invalid', 'BTC'), SyntaxError);
  assert.deepEqual(parseLiquidationMessage('Unknown', {}, 'BTC'), []);
  assert.deepEqual(parseLiquidationMessage('Binance', { e: 'aggTrade' }, 'BTC'), []);
});

test('exchange feeds track subscription status, deduplicate events and retry', () => {
  const sockets = [], timers = [], events = [], statuses = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.listeners = {}; this.readyState = 0; sockets.push(this); }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    send() {}
    close() { this.readyState = 3; }
    emit(name, data = {}) { this.listeners[name]?.(data); }
  }
  const feeds = createExchangeLiquidationFeeds({
    onEvent: (event) => events.push(event),
    onStatus: (status) => statuses.push(status),
    WebSocketCtor: FakeSocket,
    fetchFn: async () => ({ ok: true, json: async () => ({ code: '0', data: [{ instId: 'BTC-USDT-SWAP', ctType: 'linear', ctValCcy: 'BTC', ctVal: '0.01' }] }) }),
    setTimeoutFn: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimeoutFn() {},
    setIntervalFn: () => 1,
    clearIntervalFn() {}
  });
  feeds.start('BTC');
  assert.equal(sockets[3].url, 'wss://ws.bitget.com/v3/ws/public');
  sockets[3].emit('open');
  assert.match(statuses.at(-1), /Bitget SUBSCRIBING/);
  sockets[3].emit('message', { data: JSON.stringify({ event: 'subscribe' }) });
  assert.match(statuses.at(-1), /Bitget LIVE/);
  sockets[3].emit('message', { data: JSON.stringify({ event: 'error', msg: 'bad subscription' }) });
  assert.match(statuses.at(-1), /Bitget SUBSCRIPTION FAILED/);

  const bybit = sockets[0];
  bybit.emit('close');
  assert.equal(timers.at(-1).delay, 1000);
  timers.at(-1).callback();
  sockets.at(-1).emit('close');
  assert.equal(timers.at(-1).delay, 2000);
  timers.at(-1).callback();
  const reconnected = sockets.at(-1);
  reconnected.emit('open');
  reconnected.emit('close');
  assert.equal(timers.at(-1).delay, 1000);
  timers.at(-1).callback();
  const recovered = sockets.at(-1);
  recovered.emit('open');
  const message = JSON.stringify({
    topic: 'allLiquidation.BTCUSDT',
    data: [{ T: 1000, s: 'BTCUSDT', S: 'Buy', v: '2', p: '50000' }]
  });
  recovered.emit('message', { data: message });
  recovered.emit('message', { data: message });
  assert.equal(events.length, 1);
  feeds.stop();
});

test('OKX metadata follows asset changes and failures do not invent amounts', async () => {
  const sockets = [], events = [], statuses = [], timers = [], requests = [];
  class FakeSocket {
    constructor() { this.listeners = {}; sockets.push(this); }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    close() {}
    emit(name, data = {}) { this.listeners[name]?.(data); }
  }
  const feeds = createExchangeLiquidationFeeds({
    onEvent: value => events.push(value), onStatus: value => statuses.push(value),
    WebSocketCtor: FakeSocket,
    fetchFn: url => new Promise(resolve => requests.push({ url, resolve })),
    setTimeoutFn: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimeoutFn() {}, setIntervalFn() {}, clearIntervalFn() {}
  });
  const response = (coin, value) => ({ ok: true, json: async () => ({ code: '0', data: [{ instId: `${coin}-USDT-SWAP`, ctType: 'linear', ctValCcy: coin, ctVal: value }] }) });
  const message = (coin) => JSON.stringify({ arg: { channel: 'liquidation-orders', instType: 'SWAP' }, data: [{ instId: `${coin}-USDT-SWAP`, details: [{ posSide: 'long', sz: '6.97', bkPx: '47990', ts: '1000' }] }] });
  feeds.start('BTC');
  feeds.setAsset('ETH');
  requests[0].resolve(response('BTC', '0.01'));
  requests[1].resolve(response('ETH', '0.1'));
  await new Promise(setImmediate);
  sockets[6].emit('message', { data: message('ETH') });
  assert.ok(Math.abs(events[0].notional - 33449.03) < 1e-8);
  feeds.setAsset('SOL');
  requests[2].resolve({ ok: false, status: 503 });
  await new Promise(setImmediate);
  assert.match(statuses.at(-1), /contract value UNAVAILABLE; showing contracts/);
  sockets[10].emit('message', { data: message('SOL') });
  assert.equal(events.at(-1).notional, undefined);
  assert.equal(timers.at(-1).delay, 30000);
  feeds.stop();
});
