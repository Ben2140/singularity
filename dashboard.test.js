'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('three-panel dashboard uses live integrations and preserves Perp Watch', () => {
  const html = fs.readFileSync(require.resolve('./index.html'), 'utf8');
  for (const id of ['market-title', 'news-title', 'social-title', 'ticker-rows', 'news-list', 'trade-list']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /src="hyperliquid\.js\?v=1"/);
  assert.match(html, /src="feeds\.js\?v=1"/);
  assert.match(html, /href="perp-watch\.html"/);
  assert.match(fs.readFileSync(require.resolve('./perp-watch.html'), 'utf8'), /id="watch-form"/);
});

test('markets load, filter and report disconnected status', async () => {
  const elements = new Map(), sockets = [];
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      value: '', textContent: '', innerHTML: '', hidden: false, handlers: {},
      classList: { toggle(name, enabled) { this[name] = enabled; } },
      addEventListener(name, callback) { this.handlers[name] = callback; }
    });
    return elements.get(selector);
  }
  class Socket {
    constructor() { this.handlers = {}; sockets.push(this); }
    addEventListener(name, callback) { this.handlers[name] = callback; }
    send() {}
  }
  const context = vm.createContext({
    document: { querySelector: element, addEventListener() {} },
    fetch: async (url, options) => {
      const request = JSON.parse(options.body);
      return { ok: true, json: async () => request.type === 'metaAndAssetCtxs'
        ? [{ universe: [{ name: 'BTC' }, { name: 'ETH' }] }, [{ markPx: '50000', dayNtlVlm: '100' }, { markPx: '2500', dayNtlVlm: '50' }]]
        : [{ o: '100', c: '101', n: request.req.coin === 'BTC' ? 8 : 3, t: 1 }] };
    },
    WebSocket: Socket, AbortSignal, console, setInterval() {}, setTimeout() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./hyperliquid.js'), 'utf8'), context);
  await new Promise(setImmediate);
  assert.match(element('#ticker-rows').innerHTML, /BTC/);
  assert.match(element('#ticker-rows').innerHTML, /ETH/);
  element('#search').value = 'ETH';
  element('#search').handlers.input();
  assert.match(element('#ticker-rows').innerHTML, /ETH/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /BTC/);
  sockets[0].handlers.close();
  assert.equal(element('#connection-state').textContent, 'RECONNECTING');
  assert.equal(element('#market-live-dot').classList.live, false);
});
