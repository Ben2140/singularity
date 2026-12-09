'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('live trades drive the selected character without replaying or duplicating prints', async () => {
  const elements = new Map(), sockets = [], intervals = [];
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      textContent: '', innerHTML: '', dataset: {}, handlers: {},
      classList: { toggle() {} }, setAttribute() {}, querySelector() { return null; }, prepend() {}, children: [],
      addEventListener(name, handler) { this.handlers[name] = handler; }
    });
    return elements.get(selector);
  }
  const canvas = element('#arena');
  canvas.getContext = () => ({ setTransform() {} });
  canvas.getBoundingClientRect = () => ({ width: 0, height: 0 });
  const btc = element('btc'), eth = element('eth'), bull = element('bull');
  btc.dataset.asset = 'BTC'; eth.dataset.asset = 'ETH'; bull.dataset.bias = 'bull';
  const groups = { '.asset': [btc, eth], '.bias': [bull], '[data-move]': [] };
  class Socket {
    static OPEN = 1;
    constructor() { this.readyState = 1; this.sent = []; sockets.push(this); }
    send(value) { this.sent.push(JSON.parse(value)); }
    close() { this.readyState = 3; }
  }
  let releaseBtcCandles;
  const btcCandles = new Promise((resolve) => { releaseBtcCandles = resolve; });
  let recent = [];
  const response = (data) => ({ ok: true, json: async () => data });
  const context = vm.createContext({
    document: {
      createElement: () => ({ append() {}, className: "", textContent: "" }),
      querySelector: element, querySelectorAll: (selector) => groups[selector] || [],
      addEventListener() {}
    },
    fetch: async (url, options) => {
      const request = JSON.parse(options.body);
      if (request.type === 'recentTrades') return response(recent);
      if (request.type === 'clearinghouseState') return response({ assetPositions: [{ position: { coin: 'BTC', szi: '-2', liquidationPx: '101' } }] });
      if (request.type === 'candleSnapshot' && request.req.coin === 'BTC') return btcCandles;
      if (request.type === 'candleSnapshot') return response([{ t: Date.now(), o: '200', h: '210', l: '190' }]);
      return response([{ universe: [{ name: 'BTC' }, { name: 'ETH' }] }, [{ markPx: '100', openInterest: '5' }, { markPx: '200', openInterest: '6' }]]);
    },
    WebSocket: Socket, AbortSignal, console, devicePixelRatio: 1,
    ResizeObserver: class { observe() {} },
    requestAnimationFrame() {}, setTimeout() {},
    setInterval(callback) { intervals.push(callback); return intervals.length; }, clearInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./risk.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./events.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./game.js'), 'utf8'), context);
  await new Promise(setImmediate);
  sockets[0].onopen();
  assert.deepEqual(sockets[0].sent.slice(0, 2), [
    { method: 'subscribe', subscription: { type: 'allMids' } },
    { method: 'subscribe', subscription: { type: 'trades', coin: 'BTC' } }
  ]);
  sockets[0].onmessage({ data: JSON.stringify({ channel: 'allMids', data: { mids: { BTC: '100.5' } } }) });
  assert.match(element('#market-price').textContent, /\$100/);

  const trade = (tid, time = Date.now()) => ({ coin: 'BTC', side: 'B', px: '100', sz: '2', tid, time, users: [`0x${'a'.repeat(40)}`] });
  sockets[0].onmessage({ data: JSON.stringify({ channel: 'trades', data: [trade(1, Date.now() - 60000), trade(2)] }) });
  assert.equal(element('#prints').textContent, '1');
  assert.equal(vm.runInContext('state.items.length', context), 0);
  bull.handlers.click();
  await vm.runInContext('riskScanner.tick()', context);
  assert.equal(vm.runInContext('state.items.filter(item => item.risk).length', context), 1);
  assert.match(element('#risk-status').textContent, /Sampled SHORT/);
  vm.runInContext('state.items = []', context);
  sockets[0].onmessage({ data: JSON.stringify({ channel: 'trades', data: [trade(3)] }) });
  assert.equal(vm.runInContext('state.items.length', context), 0);
  recent = [trade(3), trade(4)];
  vm.runInContext('state.lastWsTradeAt = 0', context);
  await vm.runInContext('pollRecentTrades()', context);
  assert.equal(element('#prints').textContent, '3');
  vm.runInContext('state.items = [{ x: 24.4, y: 48.5 }]; animate(1000)', context);
  assert.equal(element('#score').textContent, '0001');
  vm.runInContext('state.items = [{ x: 24.4, y: 48.5, risk: true }]; animate(1100)', context);
  assert.equal(element('#score').textContent, '0006');

  eth.handlers.click();
  await new Promise(setImmediate);
  assert.equal(element('#market-price').textContent, '$200.00');
  assert.equal(element('#prints').textContent, '0');
  releaseBtcCandles(response([{ t: Date.now(), o: '100', h: '999', l: '90' }]));
  await new Promise(setImmediate);
  assert.equal(element('#daily-high').textContent, '$210.00');
  vm.runInContext("state.items = [{ x: 24.4, y: 48.5, user: '0x" + 'a'.repeat(40) + "', label: 'X', points: 3 }]; inspect(state.items[0])", context);
  assert.equal(vm.runInContext('state.paused', context), true);
  const before = element('#score').textContent;
  vm.runInContext('animate(2000)', context);
  assert.equal(element('#score').textContent, before);
  vm.runInContext('setPaused(false)', context);
  assert.equal(vm.runInContext('state.paused', context), false);
});
