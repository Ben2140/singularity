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
  assert.match(html, /src="hyperliquid\.js\?v=2"/);
  assert.match(html, /src="feeds\.js\?v=1"/);
  assert.match(html, /href="perp-watch\.html"/);
  assert.match(fs.readFileSync(require.resolve('./perp-watch.html'), 'utf8'), /id="watch-form"/);
});

test('combines current exchange candles and makes partial results explicit', async () => {
  const elements = new Map(), intervals = [], start = Math.floor(Date.now() / 900000) * 900000;
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      value: '', textContent: '', innerHTML: '', hidden: false, handlers: {},
      classList: { toggle(name, enabled) { this[name] = enabled; } },
      addEventListener(name, callback) { this.handlers[name] = callback; }
    });
    return elements.get(selector);
  }
  let failBinance = false;
  const context = vm.createContext({
    document: { querySelector: element, addEventListener() {} },
    fetch: async (url, options) => {
      if (url.includes('binance.com')) {
        if (failBinance) return { ok: false, status: 451 };
        let data;
        if (url.includes('exchangeInfo')) data = { symbols: [
          { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
          { symbol: 'ETHUSDT', baseAsset: 'ETH', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
          { symbol: 'BTCUSD', baseAsset: 'BTC', quoteAsset: 'USD', marginAsset: 'BTC', contractType: 'PERPETUAL', status: 'TRADING' }
        ] };
        else if (url.includes('ticker')) data = [{ symbol: 'BTCUSDT', lastPrice: '50100', quoteVolume: '200' }, { symbol: 'ETHUSDT', lastPrice: '2500', quoteVolume: '100' }, { symbol: 'BTCUSD', lastPrice: '50100', quoteVolume: '999' }];
        else data = [[start, 0, 0, 0, 0, 0, 0, 0, url.includes('BTCUSDT') ? 30 : 4]];
        return { ok: true, json: async () => data };
      }
      const request = JSON.parse(options.body);
      return { ok: true, json: async () => request.type === 'metaAndAssetCtxs'
        ? [{ universe: [{ name: 'BTC' }, { name: 'ETH' }] }, [{ markPx: '50000', dayNtlVlm: '100' }, { markPx: '2500', dayNtlVlm: '50' }]]
        : [{ n: request.req.coin === 'BTC' ? 8 : 3, t: start }] };
    },
    AbortSignal, console, setInterval(callback) { intervals.push(callback); }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./hyperliquid.js'), 'utf8'), context);
  await new Promise(setImmediate);
  assert.match(element('#ticker-rows').innerHTML, /BTC/);
  assert.match(element('#ticker-rows').innerHTML, /ETH/);
  assert.match(element('#ticker-rows').innerHTML, />38<small class="exchange-detail">HL 8 \+ BIN 30/);
  assert.match(element('#ticker-rows').innerHTML, /HL MARK/);
  assert.match(element('#market-status').textContent, /Hyperliquid: OK 2\/2 scanned · Binance: OK 2\/2 scanned/);
  element('#search').value = 'ETH';
  element('#search').handlers.input();
  assert.match(element('#ticker-rows').innerHTML, /ETH/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /BTC/);
  failBinance = true;
  await vm.runInContext('refreshMarkets()', context);
  assert.match(element('#market-status').textContent, /Binance: UNAVAILABLE/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /BIN 4/);
  assert.match(element('#ticker-rows').innerHTML, /HL 3/);
  vm.runInContext('sources.Hyperliquid.records.forEach(record => record.candle -= CANDLE_MS); renderMarkets()', context);
  assert.equal(element('#ticker-rows').innerHTML, '', 'expired candles are not combined with the new quarter');
  assert.equal(element('#connection-state').textContent, 'UNAVAILABLE');
});
