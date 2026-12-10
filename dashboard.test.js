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
  assert.match(html, /src="hyperliquid\.js\?v=6"/);
  assert.match(html, /src="feeds\.js\?v=4"/);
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
  const topCalls = [];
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
    AbortSignal, URL, console, setInterval(callback) { intervals.push(callback); },
    onTopAssets(symbols) { topCalls.push(symbols); }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./hyperliquid.js'), 'utf8'), context);
  await new Promise(setImmediate);
  assert.match(element('#ticker-rows').innerHTML, /BTC/);
  assert.match(element('#ticker-rows').innerHTML, /ETH/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /xyz:/);
  assert.match(element('#ticker-rows').innerHTML, /class="right mono ticks-cell">360<\/td>/, 'builder and Binance TSLA are combined');
  assert.equal((element('#ticker-rows').innerHTML.match(/>TSLA<\/b>/g) || []).length, 1);
  assert.equal(topCalls.at(-1).join(), 'BTC,TSLA,ETH');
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
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /TSLA/);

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

test('news is filtered to top markets and breaking stories use fresh unique items', async () => {
  const lists = new Map();
  function element(selector) {
    if (!lists.has(selector)) lists.set(selector, { textContent: '', children: [], replaceChildren(...items) { this.children = items; }, querySelector() { return null; }, addEventListener() {} });
    return lists.get(selector);
  }
  const stamp = ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
  const now = Date.now();
  const items = {
    google: [{ title: 'Bitcoin jumps - Reuters', pubDate: stamp(now - 600000), link: 'https://news.google.com/a' },
      { title: 'Unrelated gadget review - Verge', pubDate: stamp(now - 600000), link: 'https://news.google.com/b' },
      { title: 'TSLA deliveries beat - CNBC', pubDate: stamp(now - 600000), link: 'https://news.google.com/c' }],
    fresh: [{ title: 'Fresh story', pubDate: stamp(now - 300000), link: 'https://decrypt.co/1' }],
    old: [{ title: 'Old story', pubDate: stamp(now - 7200000), link: 'https://decrypt.co/2' }]
  };
  const context = vm.createContext({
    document: { querySelector: element, querySelectorAll: () => [], createElement: () => ({ append() {}, set className(v) {}, set textContent(v) {}, set innerHTML(v) { this.html = v; }, get content() { return { textContent: this.html }; } }) },
    fetch: async url => {
      const feed = decodeURIComponent(url.split('rss_url=')[1]);
      const data = feed.includes('decrypt') ? [...items.fresh, ...items.old] : feed.includes('cointelegraph') ? items.fresh : feed.includes('coindesk') ? null : items.google;
      return data ? { ok: true, json: async () => ({ status: 'ok', items: data }) } : { ok: false, status: 500 };
    },
    AbortSignal, URL, Intl, console, setInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feeds.js'), 'utf8'), context);
  assert.equal(vm.runInContext("matchSymbols('Bitcoin jumps as ETH slips', ['BTC', 'ETH', 'SOL']).join()", context), 'BTC,ETH');
  assert.equal(vm.runInContext("matchSymbols('Methodology of Ethics', ['ETH'])", context).length, 0);
  assert.equal(vm.runInContext("parseFeedDate('2026-12-10 15:00:00').toISOString()", context), '2026-12-10T15:00:00.000Z');
  assert.match(decodeURIComponent(vm.runInContext("newsFeedUrl(['BTC', 'TSLA'])", context)), /Bitcoin OR TSLA when:1d/);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(element('#breaking-list').children.length, 4, "stale and duplicate stories are dropped");
  assert.match(element('#breaking-updated').textContent, /3\/6 sources/);
  const post = (text, time, href) => ({ querySelector: s => s === '.tgme_widget_message_text' ? { textContent: text }
    : { getAttribute: () => href, querySelector: () => ({ getAttribute: () => time }) } });
  const parsed = vm.runInContext('parseTelegramPosts', context)({ querySelectorAll: () => [
    post('  Fed  holds\n rates ', '2026-12-10T15:00:00+00:00', 'https://t.me/trad_fin/1'), post('', 'x', 'y')] });
  assert.equal(parsed.length, 1, 'empty media-only posts are skipped');
  assert.equal(parsed[0].title, 'Fed holds rates');
  assert.equal(parsed[0].link, 'https://t.me/trad_fin/1');
  context.onTopAssets(['BTC', 'TSLA']);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(element('#news-list').children.length, 2, 'only headlines mentioning top markets remain');
  assert.equal(element('#news-count').textContent, '02');
});

test('social aggregates and filters possible calls, and reports failed sources', async () => {
  function node() {
    return {
      textContent: '', children: [], dataset: {}, handlers: {}, attributes: {},
      classList: { toggle() {} },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      querySelector() { return null; },
      addEventListener(name, callback) { this.handlers[name] = callback; },
      setAttribute(name, value) { this.attributes[name] = value; },
      set innerHTML(value) { this.html = value; },
      get content() { return { textContent: this.html || '' }; }
    };
  }
  const elements = new Map(), filters = ['all', 'bullish', 'bearish'].map((mood) => {
    const button = node();
    button.dataset.social = mood;
    return button;
  });
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, node());
    return elements.get(selector);
  }
  const context = vm.createContext({
    document: { querySelector: element, querySelectorAll: () => filters, createElement: node },
    fetch: async () => { throw new Error('offline'); },
    AbortSignal, URL, console, setInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feeds.js'), 'utf8'), context);
  await new Promise(setImmediate);
  assert.equal(element('#flow-state').textContent, 'UNAVAILABLE');

  const now = Date.now();
  const post = (title, link, age = 0) => ({ title, link, pubDate: new Date(now - age).toISOString(), author: 'trader' });
  context.redditPosts = [
    post('Buying BTC here', 'https://www.reddit.com/r/BitcoinMarkets/comments/1/'),
    post('Short ETH', 'https://www.reddit.com/r/BitcoinMarkets/comments/2/'),
    post('Not buying Bitcoin', 'https://www.reddit.com/r/BitcoinMarkets/comments/3/'),
    post('BTC long or short?', 'https://www.reddit.com/r/BitcoinMarkets/comments/4/'),
    post('Buying BTC', 'https://evil.example/5'),
    post('Buying BTC', 'https://www.reddit.com/r/BitcoinMarkets/comments/6/', 25 * 60 * 60 * 1000)
  ];
  context.telegramPosts = [post('Selling SOL', 'https://t.me/trad_fin/7')];
  vm.runInContext(`
    fetchFeed = async (url) => {
      if (url.includes('CryptoCurrency')) throw new Error('offline');
      return redditPosts.concat(redditPosts[0]);
    };
    fetchTelegram = async (channel) => channel === 'trad_fin' ? telegramPosts : [];
  `, context);
  await vm.runInContext('loadSocial()', context);
  assert.equal(element('#flow-state').textContent, 'PARTIAL');
  assert.match(element('#social-status').textContent, /r\/CryptoCurrency/);
  assert.equal(element('#trade-list').children.length, 3, 'deduplicates and excludes ambiguous, unsafe, and old posts');
  filters[2].handlers.click();
  assert.equal(element('#trade-list').children.length, 2);
  assert.equal(filters[2].attributes['aria-pressed'], 'true');
  assert.equal(filters[0].attributes['aria-pressed'], 'false');
  assert.match(element('#trade-list').children[0].children[0].children[2].textContent, /SHORT \/ SELL/);

  vm.runInContext(`fetchFeed = fetchTelegram = async () => { throw new Error('offline'); }`, context);
  await vm.runInContext('loadSocial()', context);
  assert.equal(element('#flow-state').textContent, 'UNAVAILABLE');
  assert.match(element('#social-status').textContent, /previous results/);
  assert.equal(element('#trade-list').children.length, 2);
});
