'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('dashboard starts Hyperliquid requests and renders live data', async () => {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      textContent: '', innerHTML: '', classList: { add() {}, remove() {}, toggle() {} },
      addEventListener() {}, setAttribute() {}
    });
    return elements.get(selector);
  };
  const sockets = [];
  class Socket {
    constructor(url) { this.url = url; this.sent = []; sockets.push(this); }
    send(message) { this.sent.push(JSON.parse(message)); }
    close() {}
  }
  const requests = [];
  const now = Date.now();
  const responses = {
    candleSnapshot: [{ t: Math.floor(now / 86400000) * 86400000, o: '100', h: '110', l: '90' }],
    metaAndAssetCtxs: [{ universe: [{ name: 'BTC' }] }, [{ markPx: '101', openInterest: '42' }]],
    spotMetaAndAssetCtxs: [{ tokens: [{ index: 0, name: 'USDC' }, { index: 1, name: 'UBTC' }], universe: [{ name: '@1', tokens: [1, 0] }] }, []]
  };
  const context = vm.createContext({
    document: { querySelector: element, querySelectorAll: () => [] },
    fetch: async (url, options) => {
      const { type } = JSON.parse(options.body);
      requests.push(type);
      return { ok: true, json: async () => responses[type] };
    },
    WebSocket: Socket, AbortSignal, console,
    setInterval() {}, setTimeout() {}, clearInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./game.js'), 'utf8'), context);
  await new Promise(setImmediate);

  assert.deepEqual(requests.sort(), ['candleSnapshot', 'metaAndAssetCtxs', 'spotMetaAndAssetCtxs']);
  assert.match(element('#market-price').textContent, /\$101/);
  assert.match(element('#daily-high').textContent, /\$110/);
  assert.equal(element('#spot-market-label').textContent, '@1');
  assert.equal(sockets.length, 2);

  sockets[0].onopen();
  sockets[0].onmessage({ data: JSON.stringify({ channel: 'allMids', data: { mids: { BTC: '105' } } }) });
  assert.match(element('#market-price').textContent, /\$105/);
  sockets[1].onopen();
  assert.deepEqual(sockets[1].sent[0], { method: 'subscribe', subscription: { type: 'trades', coin: '@1' } });
  vm.runInContext('state.lastPositionActivity = Date.now() - 21000', context);
  sockets[1].onmessage({ data: JSON.stringify({ channel: 'trades', data: [{ coin: '@1', side: 'B', px: '100000', sz: '2', tid: 1, time: now }] }) });
  assert.match(element('#spot-feed').innerHTML, /\$200,000/);
});
