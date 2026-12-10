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
  assert.match(html, /src="hyperliquid\.js\?v=5"/);
  assert.match(html, /src="feeds\.js\?v=1"/);
  assert.match(html, /href="perp-watch\.html"/);
  assert.match(fs.readFileSync(require.resolve('./perp-watch.html'), 'utf8'), /id="watch-form"/);
});

test('combines completed one-minute candles and makes partial results explicit', async () => {
  const elements = new Map(), intervals = [];
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      value: '', textContent: '', innerHTML: '', hidden: false, handlers: {},
      classList: { toggle(name, enabled) { this[name] = enabled; } },
      addEventListener(name, callback) { this.handlers[name] = callback; },
      querySelectorAll() { return []; }
    });
    return elements.get(selector);
  }
  let failBinance = false, failBuilder = false;
  const context = vm.createContext({
    document: { querySelector: element, addEventListener() {} },
    fetch: async (url, options) => {
      if (url.includes('binance.com')) {
        if (failBinance) return { ok: false, status: 451 };
        let data;
        if (url.includes('exchangeInfo')) data = { symbols: [
          { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
          { symbol: 'ETHUSDT', baseAsset: 'ETH', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
          { symbol: 'TSLAUSDT', baseAsset: 'TSLA', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
          { symbol: 'BTCUSD', baseAsset: 'BTC', quoteAsset: 'USD', marginAsset: 'BTC', contractType: 'PERPETUAL', status: 'TRADING' }
        ] };
        else if (url.includes('ticker')) data = [{ symbol: 'BTCUSDT', lastPrice: '50100', quoteVolume: '200' }, { symbol: 'ETHUSDT', lastPrice: '2500', quoteVolume: '100' }, { symbol: 'TSLAUSDT', lastPrice: '300', quoteVolume: '80' }, { symbol: 'BTCUSD', lastPrice: '50100', quoteVolume: '999' }];
        else {
          const params = new URL(url).searchParams;
          assert.equal(params.get('interval'), '1m');
          const end = Number(params.get('endTime')) + 1;
          assert.equal(Number(params.get('startTime')), end - 15 * 60000);
          assert.equal(params.get('limit'), '15');
          data = Array.from({ length: 15 }, (_, i) => [end - (15 - i) * 60000, 0, 0, 0, 0, 0, 0, 0, url.includes('BTCUSDT') ? 30 : 4]);
        }
        return { ok: true, json: async () => data };
      }
      const request = JSON.parse(options.body);
      if (request.type === 'perpDexs') return { ok: true, json: async () => [null, { name: 'xyz' }] };
      if (request.type === 'metaAndAssetCtxs' && request.dex === 'xyz') {
        if (failBuilder) return { ok: false, status: 500 };
        return { ok: true, json: async () => [{ universe: [{ name: 'xyz:TSLA' }] }, [{ markPx: '300', dayNtlVlm: '150' }]] };
      }
      if (request.type === 'candleSnapshot') {
        assert.equal(request.req.interval, '1m');
        assert.equal(request.req.endTime + 1 - request.req.startTime, 15 * 60000);
      }
      return { ok: true, json: async () => request.type === 'metaAndAssetCtxs'
        ? [{ universe: [{ name: 'BTC' }, { name: 'ETH' }] }, [{ markPx: '50000', dayNtlVlm: '100' }, { markPx: '2500', dayNtlVlm: '50' }]]
        : Array.from({ length: 15 }, (_, i) => ({ n: request.req.coin === 'BTC' ? 8 : request.req.coin === 'xyz:TSLA' ? 20 : 3, t: request.req.startTime + i * 60000 })) };
    },
    AbortSignal, URL, console, setInterval(callback) { intervals.push(callback); }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./hyperliquid.js'), 'utf8'), context);
  await new Promise(setImmediate);
  assert.match(element('#ticker-rows').innerHTML, /BTC/);
  assert.match(element('#ticker-rows').innerHTML, /ETH/);
  assert.match(element('#ticker-rows').innerHTML, /xyz:TSLA/);
  assert.match(element('#ticker-rows').innerHTML, /class="right mono ticks-cell">300<\/td>/);
  assert.match(element('#ticker-rows').innerHTML, />TSLA<\/b>/);
  assert.match(element('#ticker-rows').innerHTML, /class="right mono ticks-cell">570<\/td>/);
  assert.match(element('#ticker-rows').innerHTML, /cryptocurrency-icons@master\/32\/color\/btc\.png/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /class="rank"|PERP/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /HL MARK|BIN LAST|exchange-detail/);
  assert.match(element('#market-status').textContent, /Hyperliquid: OK 3\/3 scanned · Binance: OK 3\/3 scanned/);
  element('#search').value = 'ETH';
  element('#search').handlers.input();
  assert.match(element('#ticker-rows').innerHTML, /ETH/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /BTC/);
  failBinance = true;
  await vm.runInContext('refreshMarkets()', context);
  assert.match(element('#market-status').textContent, /Binance: UNAVAILABLE/);
  assert.match(element('#ticker-rows').innerHTML, /class="right mono ticks-cell">45<\/td>/);
  vm.runInContext('sources.Hyperliquid.records.forEach(record => record.end -= 4 * MINUTE_MS); renderMarkets()', context);
  assert.equal(element('#ticker-rows').innerHTML, '', 'stale windows are not displayed');
  assert.equal(element('#connection-state').textContent, 'UNAVAILABLE');
  failBuilder = true;
  await vm.runInContext('refreshMarkets()', context);
  assert.match(element('#market-status').textContent, /Hyperliquid: PARTIAL 2\/2 scanned/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /xyz:TSLA/);

  assert.equal(vm.runInContext(`sumCandles(
    Array.from({length: 15}, (_, i) => ({t: 900000 + i * 60000, n: i + 1})),
    1800000, item => item.t, item => item.n)`, context), 120);
  assert.equal(vm.runInContext(`sumCandles(
    Array.from({length: 14}, (_, i) => ({t: 900000 + i * 60000, n: 1})),
    1800000, item => item.t, item => item.n)`, context), null, 'incomplete windows are excluded');
  assert.equal(vm.runInContext(`sumCandles(
    Array.from({length: 15}, (_, i) => ({t: 900000 + (i === 14 ? 13 : i) * 60000, n: 1})),
    1800000, item => item.t, item => item.n)`, context), null, 'duplicate minutes cannot fill a gap');

  element('#search').value = '';
  vm.runInContext(`sources.Hyperliquid.records = Array.from({length: 12}, (_, i) =>
    ({coin: 'COIN' + i, count: 12 - i, price: 1, end: windowEnd()})); renderMarkets()`, context);
  assert.equal((element('#ticker-rows').innerHTML.match(/<tr>/g) || []).length, 10);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /COIN10/);
  element('#search').value = 'COIN10';
  element('#search').handlers.input();
  assert.equal(element('#ticker-rows').innerHTML, '', 'search stays within the top 10');
});
