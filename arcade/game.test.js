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
      if (request.type === 'candleSnapshot') return response([{ t: Math.floor(Date.now() / 86400000) * 86400000, o: '200', h: '210', l: '190' }]);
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

  vm.runInContext('state.price = 200; state.priceAt = Date.now(); state.levels = { dh: 220, dl: 180 }; state.lastInput = Date.now() - 10001; updateAutoplay()', context);
  assert.equal(vm.runInContext('state.auto', context), true);
  assert.equal(vm.runInContext('state.playerY', context), 0.5);
  vm.runInContext('move(-1)', context);
  assert.equal(vm.runInContext('state.auto', context), false);
  assert.equal(vm.runInContext('state.playerY', context), 0.42);
  vm.runInContext('state.lastInput = Date.now() - 10001; state.priceAt = Date.now() - 30001; updateAutoplay()', context);
  assert.equal(vm.runInContext('state.auto', context), false);
  vm.runInContext("state.bias = ''; state.priceAt = Date.now(); updateAutoplay()", context);
  assert.equal(vm.runInContext('state.bias', context), 'bull');
  assert.equal(vm.runInContext('state.auto', context), true);

  vm.runInContext(`
    const RealDate = Date;
    let clock = RealDate.parse('2026-12-09T12:00:00Z');
    Date = class extends RealDate { static now() { return clock } };
    state.liveExtremes.clear();
    buildLevels([
      {t: Date.parse('2026-12-06T00:00:00Z'), o: 102, h: 115, l: 90},
      {t: Date.parse('2026-12-09T00:00:00Z'), o: 120, h: 125, l: 110},
      {t: Date.parse('2026-12-05T00:00:00Z'), o: 100, h: 110, l: 95}
    ]);
    price(150);
  `, context);
  assert.equal(vm.runInContext('state.levels.wh', context), 115, 'Wednesday mid must not change weekend high');
  assert.equal(element('#daily-high').textContent, '$125.00');
  vm.runInContext('updateTradeLevels(130, Date.now())', context);
  assert.equal(element('#daily-high').textContent, '$130.00');
  assert.equal(vm.runInContext('state.levels.wh', context), 115);
  vm.runInContext(`buildLevels([
    {t: Date.parse('2026-12-05T00:00:00Z'), o: 100, h: 110, l: 95},
    {t: Date.parse('2026-12-06T00:00:00Z'), o: 102, h: 115, l: 90},
    {t: Date.parse('2026-12-09T00:00:00Z'), o: 120, h: 125, l: 110}
  ])`, context);
  assert.equal(element('#daily-high').textContent, '$130.00', 'an older candle response must not erase a live trade high');
  vm.runInContext(`state.liveExtremes.clear(); buildLevels([{t: Date.parse('2026-12-06T00:00:00Z'), o: 102, h: 115, l: 90}])`, context);
  assert.equal(element('#daily-high').textContent, '—');
  assert.equal(element('#weekend-high').textContent, '—', 'incomplete weekends must not show a partial high');
  vm.runInContext(`clock = Date.parse('2026-12-05T12:00:00Z'); buildLevels([
    {t: Date.parse('2026-12-05T00:00:00Z'), o: 100, h: 110, l: 95}
  ]); updateTradeLevels(120, Date.now())`, context);
  assert.equal(element('#daily-high').textContent, '$120.00');
  assert.equal(element('#weekend-high').textContent, '$120.00', 'Saturday trades update the current weekend');
  vm.runInContext(`clock = Date.parse('2026-12-12T00:00:00Z'); rollLevelDay()`, context);
  assert.equal(element('#daily-high').textContent, '—');
  assert.equal(element('#weekend-high').textContent, '—', 'the prior weekend is cleared at the next Saturday UTC');
});
