'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('three-panel dashboard uses live integrations and preserves Perp Watch', () => {
  const html = fs.readFileSync(require.resolve('./index.html'), 'utf8');
  for (const id of ['market-title', 'news-title', 'liquidations-title', 'ticker-rows', 'news-list', 'liquidation-list']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /src="hyperliquid\.js\?v=33"/);
  assert.match(html, /src="key-levels\.js\?v=6"/);
  assert.match(html, /src="whales\.js\?v=16"/);
  assert.match(html, /src="feed-cache\.js\?v=2"/);
  assert.match(html, /src="feeds\.js\?v=28"/);
  assert.match(html, /src="liquidations\.js\?v=21"/);
  assert.match(html, /src="share\.js\?v=7"/);
  assert.match(html, /<h2 id="market-title">Markets<\/h2><button[^>]+id="share-markets"[^>]+aria-label="Share markets"/);
  assert.match(html, /<h2 id="liquidations-title">Liquidations<\/h2><button[^>]+id="share-liquidations"[^>]+aria-label="Share liquidations"/);
  assert.doesNotMatch(html, /liq-filter|Filter liquidations by exchange/);
  assert.match(html, /<span id="market-session"[^>]*><\/span><span id="liq-volatility">/);
  assert.ok(html.indexOf('class="panel market-panel"') < html.indexOf('class="panel liquidation-panel"'));
  assert.ok(html.indexOf('class="panel liquidation-panel"') < html.indexOf('class="panel news-panel"'));
  assert.doesNotMatch(html, /BREAKING · LATEST FIRST/);
  assert.match(html, /Top cryptoS and Stocks perpetual markets, ranked by trades in the last 15 mins\./);
  assert.doesNotMatch(html, /id="search"|id="market-count"|id="market-updated"/);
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
  let failBinance = false, failBuilder = false, failBtcCandles = false;
  const topCalls = [], liqTopCalls = [];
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
        else if (url.includes('ticker')) data = [{ symbol: 'BTCUSDT', lastPrice: '50100', quoteVolume: '200', priceChangePercent: '1.5' }, { symbol: 'ETHUSDT', lastPrice: '2500', quoteVolume: '100' }, { symbol: 'TSLAUSDT', lastPrice: '300', quoteVolume: '80' }, { symbol: 'BTCUSD', lastPrice: '50100', quoteVolume: '999' }];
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
        return { ok: true, json: async () => [{ universe: [{ name: 'xyz:TSLA' }] }, [{ markPx: '300', prevDayPx: '320', dayNtlVlm: '150' }]] };
      }
      if (request.type === 'candleSnapshot') {
        assert.equal(request.req.interval, '1m');
        assert.equal(request.req.endTime + 1 - request.req.startTime, 15 * 60000);
        if (failBtcCandles && request.req.coin === 'BTC') return { ok: false, status: 429 };
      }
      return { ok: true, json: async () => request.type === 'metaAndAssetCtxs'
        ? [{ universe: [{ name: 'BTC' }, { name: 'ETH' }] }, [{ markPx: '50000', prevDayPx: '49000', dayNtlVlm: '100' }, { markPx: '2500', dayNtlVlm: '50' }]]
        : Array.from({ length: 15 }, (_, i) => ({ n: request.req.coin === 'BTC' ? 8 : request.req.coin === 'xyz:TSLA' ? 20 : 3, t: request.req.startTime + i * 60000 })) };
    },
    AbortSignal, URL, console, setInterval(callback) { intervals.push(callback); },
    onTopAssets(symbols) { topCalls.push(symbols); },
    onTopLiquidationAssets(symbols) { liqTopCalls.push(symbols); }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./key-levels.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./hyperliquid.js'), 'utf8'), context);
  await new Promise(setImmediate);
  assert.match(element('#ticker-rows').innerHTML, /BTC/);
  assert.match(element('#ticker-rows').innerHTML, /<button type="button" class="asset ticker-trigger" aria-label="Show BTC key levels and wallets">/);
  assert.match(element('#ticker-rows').innerHTML, /ETH/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /xyz:/);
  assert.match(element('#ticker-rows').innerHTML, /class="right mono change-cell down">-6\.25%<\/td>/, 'builder and Binance TSLA are combined and show 24h change');
  assert.match(element('#ticker-rows').innerHTML, /class="right mono change-cell up">\+2\.04%<\/td>/);
  assert.match(element('#ticker-rows').innerHTML, /class="right mono change-cell">—<\/td>/, 'missing change is not invented');
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /ticks-cell/);
  assert.equal((element('#ticker-rows').innerHTML.match(/>TSLA<\/b>/g) || []).length, 1);
  assert.equal(topCalls.at(-1).join(), 'BTC,TSLA,ETH');
  assert.equal(liqTopCalls.at(-1).join(), 'BTC,TSLA,ETH');
  assert.match(element('#ticker-rows').innerHTML, /cryptocurrency-icons@master\/32\/color\/btc\.png/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /class="rank"|PERP/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /HL MARK|BIN LAST|exchange-detail/);
  assert.match(element('#market-status').textContent, /Hyperliquid: OK 3\/3 scanned · Binance: OK 3\/3 scanned/);
  failBtcCandles = true;
  await vm.runInContext('refreshMarkets()', context);
  assert.match(element('#market-status').textContent, /Hyperliquid: PARTIAL 2\/3 scanned/);
  assert.equal(topCalls.at(-1)[0], 'BTC', 'a failed high-volume market retains its last count');
  assert.equal(vm.runInContext("sources.Hyperliquid.records.filter(record => record.symbol === 'BTC').length", context), 1);
  failBtcCandles = false;
  failBinance = true;
  await vm.runInContext('refreshMarkets()', context);
  assert.match(element('#market-status').textContent, /Binance: STALE/, 'previous rows stay visible while an exchange is failing');
  assert.equal(element('#connection-state').textContent, 'PARTIAL DATA');
  assert.match(element('#ticker-rows').innerHTML, /ETH/);
  vm.runInContext('Object.values(sources).forEach(source => source.records.forEach(record => record.end -= 7 * MINUTE_MS)); renderMarkets()', context);
  assert.match(element('#ticker-rows').innerHTML, /BTC/, 'older rankings remain visible during failures');
  assert.equal(element('#connection-state').textContent, 'STALE RANKINGS');
  assert.ok(liqTopCalls.at(-1).length, 'liquidations retain the last known tickers');
  failBuilder = true;
  await vm.runInContext('refreshMarkets()', context);
  assert.match(element('#market-status').textContent, /Hyperliquid: PARTIAL 2\/2 scanned/);
  assert.match(element('#ticker-rows').innerHTML, /TSLA/, 'a failed builder discovery retains its last known markets');
  failBuilder = false;
  failBinance = false;
  await vm.runInContext('refreshMarkets()', context);
  assert.equal(vm.runInContext("sources.Hyperliquid.records.filter(record => record.symbol === 'BTC').length", context), 1, 'recovery replaces retained counts');
  assert.equal(element('#connection-state').textContent, 'DATA AVAILABLE', 'the stale warning clears when both exchanges recover');

  assert.equal(vm.runInContext(`sumCandles(
    Array.from({length: 15}, (_, i) => ({t: 900000 + i * 60000, n: i + 1})),
    1800000, item => item.t, item => item.n)`, context), 120);
  assert.equal(vm.runInContext(`sumCandles(
    Array.from({length: 14}, (_, i) => ({t: 900000 + i * 60000, n: 1})),
    1800000, item => item.t, item => item.n)`, context), null, 'incomplete windows are excluded');
  assert.equal(vm.runInContext(`sumCandles(
    Array.from({length: 15}, (_, i) => ({t: 900000 + (i === 14 ? 13 : i) * 60000, n: 1})),
    1800000, item => item.t, item => item.n)`, context), null, 'duplicate minutes cannot fill a gap');

  vm.runInContext(`sources.Binance.records = []; sources.Hyperliquid.records = Array.from({length: 12}, (_, i) =>
    ({coin: 'COIN' + i, count: 12 - i, price: 1, end: windowEnd()})); renderMarkets()`, context);
  assert.equal((element('#ticker-rows').innerHTML.match(/<tr[ >]/g) || []).length, 10);
  assert.match(element('#ticker-rows').innerHTML, /COIN9/);
  assert.doesNotMatch(element('#ticker-rows').innerHTML, /COIN10/);
  assert.equal(topCalls.at(-1).length, 10, 'news receives all displayed tickers');
  assert.equal(liqTopCalls.at(-1).join(), topCalls.at(-1).join(), 'liquidations use the displayed top tickers');

  let finishBinance;
  context.pendingBinance = new Promise(resolve => { finishBinance = resolve; });
  vm.runInContext(`loadHyperliquid = async () => ({ records: [{ coin: 'NEW', price: 2, count: 100, end: windowEnd() }], total: 1 });
    loadBinance = () => pendingBinance`, context);
  const pending = vm.runInContext('refreshMarkets()', context);
  await new Promise(setImmediate);
  assert.match(element('#ticker-rows').innerHTML, /COIN0/, 'one exchange cannot publish a half-updated ranking');
  assert.doesNotMatch(element('#ticker-rows').innerHTML, />NEW</);
  finishBinance({ records: [], total: 0 });
  await pending;
  assert.match(element('#ticker-rows').innerHTML, />NEW</);
  assert.equal(element('#connection-state').textContent, 'PARTIAL DATA');
});

test('partial scans retain only eligible missing markets and replace them after recovery', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, { textContent: '', innerHTML: '', hidden: false,
      classList: { toggle() {} }, addEventListener() {}, querySelectorAll: () => [] });
    return elements.get(selector);
  };
  const context = vm.createContext({
    document: { querySelector: element, addEventListener() {} }, fetch: () => new Promise(() => {}),
    AbortSignal, console, setInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./hyperliquid.js'), 'utf8'), context);
  vm.runInContext(`refreshing = false;
    sources.Hyperliquid = { status: 'OK', total: 3, scanned: 3, records: [
      {symbol: 'BTC', coin: 'BTC', price: 100, count: 100, end: windowEnd()},
      {symbol: 'ETH', coin: 'ETH', price: 10, count: 50, end: windowEnd()},
      {symbol: 'OLD', coin: 'OLD', price: 1, count: 25, end: windowEnd()}
    ]};
    loadHyperliquid = async () => ({records: [{symbol: 'ETH', coin: 'ETH', price: 11, count: 60, end: windowEnd()}],
      total: 2, candidateSymbols: ['BTC', 'ETH']});
    loadBinance = async () => ({records: [], total: 0});`, context);
  await context.refreshMarkets();
  assert.equal(vm.runInContext("sources.Hyperliquid.records.map(r => r.symbol).sort().join(',')", context), 'BTC,ETH');
  assert.equal(vm.runInContext("sources.Hyperliquid.records.find(r => r.symbol === 'BTC').count", context), 100);
  assert.match(element('#market-status').textContent, /PARTIAL 1\/2 scanned/);
  await context.refreshMarkets();
  assert.equal(vm.runInContext('sources.Hyperliquid.records.length', context), 2, 'repeated partial scans do not duplicate records');
  vm.runInContext(`loadHyperliquid = async () => ({records: [
    {symbol: 'BTC', coin: 'BTC', price: 101, count: 80, end: windowEnd()},
    {symbol: 'ETH', coin: 'ETH', price: 11, count: 60, end: windowEnd()}
  ], total: 2, candidateSymbols: ['BTC', 'ETH']})`, context);
  await context.refreshMarkets();
  assert.equal(vm.runInContext("sources.Hyperliquid.records.find(r => r.symbol === 'BTC').count", context), 80);
  assert.equal(vm.runInContext('sources.Hyperliquid.records.length', context), 2);
});

test('session scan starts without a hover and pauses in hidden tabs', async () => {
  const elements = new Map(), intervals = [];
  let scans = 0, session = 'Asia';
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      textContent: '', innerHTML: '', classList: { toggle() {} },
      addEventListener() {}, querySelectorAll() { return []; }
    });
    return elements.get(selector);
  };
  const document = { querySelector: element, visibilityState: 'visible', addEventListener() {} };
  const context = vm.createContext({
    document, fetch: () => new Promise(() => {}), AbortSignal, console,
    loadWhales: async () => { scans++; return { session: { start: 1 } }; },
    whaleSession: () => ({ start: 1, name: session }),
    setInterval(callback) { intervals.push(callback); }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./hyperliquid.js'), 'utf8'), context);
  await new Promise(setImmediate);
  assert.equal(scans, 1, 'scans when the dashboard opens');
  assert.equal(element('#market-session').textContent, 'ASIA SESSION');
  session = 'Europe';
  vm.runInContext('updateClock()', context);
  assert.equal(element('#market-session').textContent, 'EUROPE SESSION');
  session = 'US';
  vm.runInContext('updateClock()', context);
  assert.equal(element('#market-session').textContent, 'US SESSION');
  document.visibilityState = 'hidden';
  const scanner = intervals.find(callback => callback.name === 'refreshWhaleSession');
  assert.ok(scanner, 'session scan is scheduled');
  await scanner();
  assert.equal(scans, 1, 'hidden tabs do not start scans');
  document.visibilityState = 'visible';
  await scanner();
  assert.equal(scans, 2, 'visible tabs check for a new session');
});

test('desktop hover card opens in liquidations and dismisses after ten seconds idle', async () => {
  const elements = new Map(), timers = new Map();
  let nextTimer = 0;
  const node = () => ({
    textContent: '', innerHTML: '', hidden: false, children: [], style: {}, handlers: {}, dataset: {}, content: { children: [] }, offsetWidth: 360, offsetHeight: 200,
    classList: { toggle() {} },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    insertBefore(child) { this.children.push(child); },
    remove() {},
    setAttribute() {},
    addEventListener(name, callback) { this.handlers[name] = callback; },
    querySelectorAll() { return []; }
  });
  const document = {
    body: node(), addEventListener() {},
    createElement: node,
    querySelector(selector) {
      if (!elements.has(selector)) {
        const el = node();
        if (selector === '.liquidation-panel') el.getBoundingClientRect = () => ({ left: 420, right: 900, top: 100, bottom: 800 });
        elements.set(selector, el);
      }
      return elements.get(selector);
    }
  };
  const context = vm.createContext({
    document, window: { innerWidth: 1400, innerHeight: 900, addEventListener() {} },
    fetch: () => new Promise(() => {}), AbortSignal, console, URL, Intl,
    loadWhales: async () => ({ session: { start: 1, name: 'Asia' }, accounts: [], time: 1 }),
    whaleSession: () => ({ start: 1, name: 'Asia' }),
    loadKeyLevels: async () => [],
    setInterval() {},
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./key-levels.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./whales.js'), 'utf8'), context);
  vm.runInContext(`loadWhales = async () => ({session: {start: 1, name: 'Asia'}, accounts: [], time: 1});
    whaleSession = () => ({start: 1, name: 'Asia'});
    loadKeyLevels = async () => []`, context);
  vm.runInContext(fs.readFileSync(require.resolve('./hyperliquid.js'), 'utf8'), context);
  const row = { dataset: { coin: 'BTC' }, getBoundingClientRect: () => ({ left: 100, right: 300, top: 350, bottom: 370 }) };
  vm.runInContext(`latestItems.set('BTC', {coin: 'BTC', source: 'Hyperliquid', record: {coin: 'BTC', price: 100}})`, context);
  await context.showKeyLevelCard(row, false);
  const card = vm.runInContext('levelCard.element', context);
  assert.ok(Number.parseFloat(card.style.left) >= 432 && Number.parseFloat(card.style.left) <= 528,
    'desktop tooltip stays inside the Liquidations panel');
  assert.equal(card.style.top, '350px');
  let [[timerId, timer]] = [...timers.entries()];
  assert.equal(timer.delay, 10000);
  card.handlers.pointermove();
  assert.equal(timers.has(timerId), false, 'card activity restarts the idle countdown');
  [[timerId, timer]] = [...timers.entries()];
  assert.equal(timer.delay, 10000);
  timer.callback();
  assert.equal(card.hidden, true);
});

test('only ticker buttons open market details on hover, focus and click', () => {
  const elements = new Map(), handlers = {};
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, { textContent: '', innerHTML: '', classList: { toggle() {} },
      addEventListener(name, callback) { if (selector === '#ticker-rows') handlers[name] = callback; }, querySelectorAll: () => [] });
    return elements.get(selector);
  };
  const context = vm.createContext({ document: { querySelector: element, addEventListener() {} }, fetch: () => new Promise(() => {}),
    AbortSignal, console, setInterval() {} });
  vm.runInContext(fs.readFileSync(require.resolve('./hyperliquid.js'), 'utf8'), context);
  vm.runInContext('var opens = []; showKeyLevelCard = (row, pinned) => opens.push([row.dataset.coin, pinned]);', context);
  const row = { dataset: { coin: 'BTC' } };
  const ticker = { closest: selector => selector === 'tr' ? row : null };
  const onTicker = { target: { closest: selector => selector === '.ticker-trigger' ? ticker : null } };
  const onPrice = { target: { closest: () => null } };
  for (const event of ['mouseover', 'focusin', 'click']) handlers[event](onPrice);
  assert.equal(vm.runInContext('opens.length', context), 0);
  for (const event of ['mouseover', 'focusin', 'click']) handlers[event](onTicker);
  assert.equal(vm.runInContext('JSON.stringify(opens)', context), '[["BTC",false],["BTC",true],["BTC",true]]');
});

test('market card hides unmatched whales and copies a linked trader story', async () => {
  const elements = new Map();
  let copied = '';
  function node() {
    return {
      children: [], style: {}, classList: { toggle() {} }, hidden: false, attributes: {}, handlers: {},
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, callback) { this.handlers[name] = callback; }, querySelectorAll() { return []; }
    };
  }
  function element(selector) {
    if (!elements.has(selector)) {
      const el = node();
      if (selector === '#ticker-rows') delete el.children;
      elements.set(selector, el);
    }
    return elements.get(selector);
  }
  const context = vm.createContext({
    document: { querySelector: element, createElement: node, addEventListener() {}, body: node() },
    window: { innerWidth: 1000, innerHeight: 1000, addEventListener() {} },
    navigator: { clipboard: { async writeText(value) { copied = value; } } },
    fetch: () => new Promise(() => {}), AbortSignal, console, setInterval() {}
  });
  for (const file of ['./key-levels.js', './whales.js', './hyperliquid.js']) vm.runInContext(fs.readFileSync(require.resolve(file), 'utf8'), context);
  vm.runInContext(`latestItems.set('BTC', { coin: 'BTC', record: { price: 100 } });
    Object.assign(levelCard, { coin: 'BTC', row: { getBoundingClientRect: () => ({left: 0, top: 0, bottom: 20}) }, levels: [
      {scope: 'Daily', kind: 'Open', value: 100}, {scope: 'Weekly', kind: 'Low', value: 105},
      {scope: 'Daily', kind: 'High', value: 110}, {scope: 'Weekend', kind: 'Open', value: 100}
    ], loading: false, whales: null });
    drawKeyLevelCard()`, context);
  const card = vm.runInContext('levelCard.element', context);
  assert.ok(card.children.some(child => child.className === 'kl-row kl-high'));
  assert.ok(card.children.some(child => child.className === 'kl-row kl-low kl-period nearest'));
  assert.ok(card.children.some(child => child.className === 'kl-row kl-open kl-period'));
  assert.deepEqual(card.children.filter(child => child.className?.startsWith('kl-row')).map(child => child.children[0].textContent),
    ['Daily High', 'New Weekly Low', 'Daily/Weekend Open']);
  assert.equal(card.children.some(child => child.className === 'whale-section'), false, 'unavailable data is hidden');
  vm.runInContext(`levelCard.whales = {time: Date.now(), session: {name: 'US'}, partial: true, accounts: [{address: '0x1111111111111111111111111111111111111111', day: 1, week: 0,
    positions: [{coin: 'ETH', size: 2, value: 100, pnl: 10, entry: 20, liquidation: 10}]}]}; drawKeyLevelCard()`, context);
  assert.equal(card.children.some(child => child.className === 'whale-section'), false, 'unmatched data is hidden');
  vm.runInContext(`levelCard.whales.accounts[0].positions[0].coin = 'BTC'; drawKeyLevelCard()`, context);
  const section = card.children.find(child => child.className === 'whale-section');
  assert.ok(section, 'matching whale is visible');
  assert.equal(section.children.some(child => child.textContent === 'SMART TRADERS'), false);
  assert.equal(section.children.filter(child => child.className === 'whale-row').length, 1, 'only matching periods are shown');
  const whaleRow = section.children.find(child => child.className === 'whale-row');
  assert.equal(whaleRow.children[0].className, 'whale-pnl');
  assert.deepEqual(whaleRow.children[0].children.map(chip => chip.textContent), ['Daily PnL +$1', 'Weekly PnL $0']);
  const link = whaleRow.children[1].children[1];
  assert.equal(link.textContent, '0x111111...11111');
  assert.equal(link.href, 'https://hyperdash.com/address/0x1111111111111111111111111111111111111111?ref=cr2140');
  assert.equal(link.attributes['aria-label'], '0x111111...11111 · Hyperdash wallet profile');
  const copy = whaleRow.children[4].children[1];
  assert.equal(whaleRow.children[4].className, 'whale-details');
  assert.ok(whaleRow.children[4].children[0].children.some(child => child.textContent === '$20'));
  assert.equal(whaleRow.children[4].children.length, 2);
  assert.equal(whaleRow.children[4].children[1].className, 'whale-copy');
  assert.equal(whaleRow.children.length, 5, 'wallet story has no referral signup action');
  assert.ok(whaleRow.children[2].children.some(child => child.className === 'trader-positive'));
  assert.ok(whaleRow.children[2].children.some(child => child.className === 'trader-highlight' && child.textContent === '$BTC'));
  assert.equal(copy.attributes['aria-label'], 'Copy daily trader story');
  await copy.handlers.click();
  assert.match(copied, /^[A-Z][^\n]+ 0x111111\.\.\.11111 — /);
  assert.match(copied, /US session/);
  assert.doesNotMatch(copied, /arkm\.com|Hyperdash referral:|Leaderboard checked:/);
  assert.equal(copy.attributes['aria-label'], 'Story copied');
  let rich;
  context.Blob = Blob;
  context.ClipboardItem = class { constructor(data) { this.data = data; } };
  context.navigator.clipboard.write = async items => { rich = items[0].data; };
  await copy.handlers.click();
  assert.match(await rich['text/html'].text(), / <a href="https:\/\/hyperdash.com\/address\/0x1111111111111111111111111111111111111111\?ref=cr2140">0x111111\.\.\.11111<\/a>/);
  assert.doesNotMatch(await rich['text/html'].text(), /arkm\.com/);
  assert.equal(await rich['text/plain'].text(), copied);
  vm.runInContext(`levelCard.whales.accounts[0].week = 10; drawKeyLevelCard()`, context);
  assert.equal(card.children.find(child => child.className === 'whale-section').children.filter(child => child.className === 'whale-row').length, 1, 'one wallet is never shown twice');
  vm.runInContext(`levelCard.whales.accounts.push({address: '0x2222222222222222222222222222222222222222', day: 0, week: 5, positions: [{coin: 'BTC', size: 2, value: 100, pnl: 5}]}); drawKeyLevelCard()`, context);
  const stories = card.children.find(child => child.className === 'whale-section').children.filter(child => child.className === 'whale-row');
  assert.deepEqual(stories.map(row => row.children[1].children[1].textContent), ['0x111111...11111', '0x222222...22222']);
  vm.runInContext(`var highlightTest = document.createElement('p'); appendTraderHighlights(highlightTest, '-$25 in unrealized loss on a 3x short with $BTC')`, context);
  const highlighted = vm.runInContext('highlightTest.children.filter(child => typeof child !== "string")', context);
  assert.equal(highlighted.find(child => child.textContent === '-$25 in unrealized loss').className, 'trader-negative');
  assert.equal(highlighted.find(child => child.textContent === 'short').className, 'trader-negative');
});

test('breaking headlines fit story and source within three lines', () => {
  const css = fs.readFileSync(require.resolve('./dashboard.css'), 'utf8');
  assert.match(css, /\.news-panel \.headline h3\{[^}]*-webkit-line-clamp:2/);
  assert.match(css, /#breaking-list \.headline h3\{[^}]*max-height:4\.35em/);
  assert.match(css, /#breaking-list \.headline h3 \.source\{[^}]*white-space:nowrap/);
  assert.match(css, /\.breaking-list\{[^}]*max-height:none;overflow:visible/);
  assert.match(css, /\.headline-source\{display:flex;justify-content:flex-end/);
});

test('news is filtered to top markets and breaking stories use fresh unique items', async () => {
  const lists = new Map();
  function element(selector) {
    if (!lists.has(selector)) lists.set(selector, { textContent: '', children: [], replaceChildren(...items) { this.children = items; }, querySelector() { return null; }, querySelectorAll() { return this.children; }, addEventListener() {} });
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
    document: { addEventListener() {}, querySelector: element, querySelectorAll: () => [], createElement: () => ({ append() {}, set className(v) {}, set textContent(v) {}, set innerHTML(v) { this.html = v; }, get content() { return { textContent: this.html }; } }) },
    fetch: async url => {
      const feed = decodeURIComponent(url.split('rss_url=')[1]);
      const data = feed.includes('decrypt') ? [...items.fresh, ...items.old] : feed.includes('cointelegraph') ? items.fresh : feed.includes('coindesk') ? null : items.google;
      return data ? { ok: true, json: async () => ({ status: 'ok', items: data }) } : { ok: false, status: 500 };
    },
    AbortSignal, URL, Intl, console, setInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feed-cache.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./feeds.js'), 'utf8'), context);
  assert.equal(vm.runInContext("matchSymbols('Bitcoin jumps as ETH slips', ['BTC', 'ETH', 'SOL']).join()", context), 'BTC,ETH');
  assert.equal(vm.runInContext("matchSymbols('Methodology of Ethics', ['ETH'])", context).length, 0);
  assert.equal(vm.runInContext("parseFeedDate('2026-12-10 15:00:00').toISOString()", context), '2026-12-10T15:00:00.000Z');
  const sameStory = vm.runInContext('sameStory', context);
  assert.ok(sameStory({ title: 'BREAKING: Bitcoin ETF sees record inflows today' },
    { title: 'Bitcoin ETF sees record inflows today - Reuters', link: 'https://news.google.com/a' }));
  assert.ok(sameStory({ title: 'Bitcoin ETF sees record inflows today' }, { title: 'Record Bitcoin ETF inflows seen today' }));
  assert.equal(sameStory({ title: 'Bitcoin ETF inflows reach 100 million' }, { title: 'Bitcoin ETF inflows reach 200 million' }), false);
  assert.equal(sameStory({ title: 'Bitcoin rises today' }, { title: 'Bitcoin falls today' }), false);
  assert.match(decodeURIComponent(vm.runInContext("newsFeedUrl(['BTC', 'TSLA'])", context)), /Bitcoin OR Tesla when:1d/);
  vm.runInContext("var latestItems = new Map([['BTC', {record: {change: 8}}], ['SOL', {record: {change: -2}}]]); tickerChanges12h = new Map([['BTC', -2], ['SOL', 8]])", context);
  const ranked = vm.runInContext(`rankMarketNews([
    {item: {title: 'Bitcoin conference opens'}, symbols: ['BTC']},
    {item: {title: 'Bitcoin surges to new high'}, symbols: ['BTC']},
    {item: {title: 'Bitcoin falls as outflows mount'}, symbols: ['BTC']},
    {item: {title: 'Solana rallies after listing'}, symbols: ['SOL']}])`, context);
  assert.deepEqual(Array.from(ranked, entry => entry.item.title), ['Solana rallies after listing', 'Bitcoin falls as outflows mount',
    'Bitcoin conference opens', 'Bitcoin surges to new high'], 'headlines matching the direction of the move lead');
  assert.ok(Math.abs(vm.runInContext('hourlyChange12h([{time: 0, open: 100}, {time: 3600000, open: 102}, {time: 12 * 3600000, open: 120}], 110, 12 * 3600000)', context) - 10) < 1e-10,
    '12-hour move uses the hourly open at the 12-hour cutoff, not the existing 24-hour change');
  vm.runInContext('latestItems = new Map()', context);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(element('#breaking-list').children.length, 3, 'only the latest three unique stories remain');
  assert.match(element('#breaking-updated').textContent, /3\/13 sources/);
  assert.equal(vm.runInContext('BREAKING_FEEDS.filter(feed => feed.x).map(feed => feed.x)', context).slice(0, 4).join(','),
    'tradfi,watcherguru,FirstSquawk,kobeissiletter');
  const post = (text, time, href) => ({ querySelector: s => s === '.tgme_widget_message_text' ? { textContent: text }
    : { getAttribute: () => href, querySelector: () => ({ getAttribute: () => time }) } });
  const parsed = vm.runInContext('parseTelegramPosts', context)({ querySelectorAll: () => [
    post('  Fed  holds\n rates ', '2026-12-10T15:00:00+00:00', 'https://t.me/trad_fin/1'), post('', 'x', 'y')] });
  assert.equal(parsed.length, 1, 'empty media-only posts are skipped');
  assert.equal(parsed[0].title, 'Fed holds rates');
  assert.equal(parsed[0].link, 'https://t.me/trad_fin/1');
  const tweet = (props) => ({ content: { tweet: { id_str: '123', full_text: 'BREAKING: Fed cuts rates https://t.co/abc', created_at: 'Thu Dec 10 15:00:00 +0000 2026', user: { screen_name: 'TradFi' }, ...props } } });
  const timeline = { props: { pageProps: { timeline: { entries: [tweet({}), tweet({ id_str: '124', retweeted_status: {} }),
    tweet({ id_str: '125', in_reply_to_status_id_str: '1' }), tweet({ id_str: '126', user: { screen_name: 'other' } })] } } } };
  const tweets = vm.runInContext('parseXTimeline', context)(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(timeline)}</script>`, 'tradfi');
  assert.equal(tweets.length, 1, 'reposts, replies and other authors are skipped');
  assert.equal(tweets[0].title, 'BREAKING: Fed cuts rates');
  assert.equal(tweets[0].pubDate, '2026-12-10T15:00:00.000Z');
  assert.equal(tweets[0].link, 'https://x.com/tradfi/status/123');
  assert.equal(vm.runInContext('parseXTimeline("<html></html>", "tradfi")', context).length, 0);
  context.onTopAssets(['BTC', 'TSLA']);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(element('#news-list').children.length, 1, 'a headline already in breaking news is not repeated');
  assert.equal(element('#news-count').textContent, '01');
});

test('news places a safe source link below each headline', () => {
  function node(tagName) {
    return {
      tagName, children: [], textContent: '',
      append(...children) { this.children.push(...children); },
      set innerHTML(value) { this.html = value; }, get content() { return { textContent: this.html }; }
    };
  }
  const context = vm.createContext({
    document: { addEventListener() {}, querySelector: () => node('div'), createElement: node },
    feedCache: { read: () => null, write() {} },
    fetch: () => new Promise(() => {}), AbortSignal, URL, Intl, console, setInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feeds.js'), 'utf8'), context);
  const makeNewsItem = vm.runInContext('makeNewsItem', context);
  const article = makeNewsItem({ title: 'Crypto rules coming - CoinDesk', link: 'https://news.google.com/story' });
  const title = article.children[1], sourceRow = article.children[2], source = sourceRow.children[0];
  assert.equal(article.children.length, 3, 'source is placed below the headline');
  assert.equal(title.textContent, 'Crypto rules coming');
  assert.equal(sourceRow.className, 'headline-source');
  assert.equal(source.tagName, 'a');
  assert.equal(source.textContent, 'CoinDesk');
  assert.equal(source.href, 'https://news.google.com/story');
  assert.equal(source.rel, 'noopener noreferrer');
  const unsafe = makeNewsItem({ title: 'Crypto rules coming', link: 'https://example.com/story' }, { source: 'CoinDesk' });
  assert.equal(unsafe.children[2].children[0].tagName, 'span', 'untrusted links are not clickable');
  assert.equal(unsafe.children[2].children[0].textContent, 'CoinDesk');
  const noSource = makeNewsItem({ title: 'Crypto rules coming' });
  assert.equal(noSource.children[2].children[0].textContent, 'Financial media');
  const breaking = makeNewsItem({ title: 'Crypto rules coming - Reuters', link: 'https://news.google.com/story' },
    { breaking: true, source: 'Google News', hosts: ['news.google.com'] });
  assert.equal(breaking.children[1].children[0].textContent, 'Crypto rules ');
  assert.equal(breaking.children[1].children[1].children[0].textContent, 'coming');
  assert.equal(breaking.children[1].children[1].children[1], '\u00a0·\u00a0');
  assert.equal(breaking.children[1].children[1].children[2].textContent, 'Reuters');
  assert.equal(breaking.children[1].children[1].children[2].href, 'https://news.google.com/story');
});

test('market headline tags show the measured 12-hour move without driver wording', () => {
  const elements = new Map();
  function node() {
    return {
      className: '', textContent: '', children: [], style: {},
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      set innerHTML(value) { this.html = value; }, get content() { return { textContent: this.html }; }
    };
  }
  const context = vm.createContext({
    document: { addEventListener() {}, querySelector: key => elements.get(key) || elements.set(key, node()).get(key), createElement: node },
    feedCache: { read: () => null, write() {} },
    fetch: () => new Promise(() => {}), AbortSignal, URL, Intl, console, setInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feeds.js'), 'utf8'), context);
  vm.runInContext("latestItems = new Map([['BTC', {record: {change: -20}}]]); tickerChanges12h = new Map([['BTC', 1.25]])", context);
  context.renderMarketNews([{ item: { title: 'Bitcoin surges after ETF approval', pubDate: new Date().toISOString(), author: 'Reuters' }, symbols: ['BTC'] }]);
  const tag = elements.get('#news-list').children[0].tagEl;
  assert.equal(tag.textContent, '▲ $BTC +1.25% 12H');
  assert.doesNotMatch(tag.textContent, /POSSIBLE DRIVER|24H/);
});

test('breaking story fitting leaves room for the source and restores text when space grows', () => {
  const context = vm.createContext({
    document: { addEventListener() {}, querySelector: () => ({}), createElement: () => ({}) },
    feedCache: { read: () => null, write() {} },
    fetch: () => new Promise(() => {}), AbortSignal, URL, Intl, console, setInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feeds.js'), 'utf8'), context);
  const text = { textContent: '' }, lastWord = { textContent: '' };
  let capacity = 20;
  const title = { clientWidth: 100, clientHeight: 3, scrollWidth: 100, get scrollHeight() { return (text.textContent + lastWord.textContent).length <= capacity ? 3 : 5; }, getBoundingClientRect: () => ({ right: 100 }) };
  const source = { style: {}, getBoundingClientRect: () => ({ right: 80 }) };
  const article = { breakingTitle: title, breakingText: text, breakingLastWord: lastWord, breakingSource: source, breakingHeadline: 'A much longer headline for a breaking story' };
  context.fitBreakingHeadline(article);
  assert.ok(lastWord.textContent.endsWith('…'));
  assert.ok((text.textContent + lastWord.textContent).length <= capacity);
  assert.equal(source.style.marginLeft, '19px');
  capacity = 100;
  context.fitBreakingHeadline(article);
  assert.equal(text.textContent + lastWord.textContent, article.breakingHeadline);
});

test('news shows only the newest breaking tag and keeps three latest market stories visible', async () => {
  const elements = new Map(), now = Date.now();
  function node() {
    return {
      className: '', textContent: '', hidden: false, children: [],
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      querySelector() { return null; },
      querySelectorAll() { return this.children.filter((child) => child.className?.includes('headline')); },
      set innerHTML(value) { this.html = value; }, get content() { return { textContent: this.html }; }
    };
  }
  const element = key => elements.get(key) || elements.set(key, node()).get(key);
  const list = element('#news-list');
  list.clientHeight = 300;
  Object.defineProperty(list, 'scrollHeight', { get() { return this.children.filter((item) => !item.hidden).length * 100; } });
  const stories = [2, 4, 0, 3, 1].map((age) => ({
    title: `Bitcoin story ${age}`, pubDate: new Date(now - age * 60000).toISOString(), author: `Outlet ${age === 1 ? 0 : age}`
  }));
  let breakingFeed = 0;
  const breakingStory = () => {
    const item = stories[breakingFeed++ % stories.length];
    return [{ ...item, title: item.title.replace('Bitcoin', 'Breaking') }];
  };
  const context = vm.createContext({
    document: { addEventListener() {}, querySelector: element, createElement: node },
    fetch: async (url) => url.includes('rss2json')
      ? { ok: true, json: async () => ({ status: 'ok', items: decodeURIComponent(decodeURIComponent(url)).includes('when:1d') ? stories : breakingStory() }) }
      : { ok: false, status: 500 },
    AbortSignal, URL, Intl, console, setInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feed-cache.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./feeds.js'), 'utf8'), context);
  context.onTopAssets(['BTC']);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(list.children.length, 3);
  assert.deepEqual(list.children.map((item) => item.children[1].textContent), ['Bitcoin story 0', 'Bitcoin story 2', 'Bitcoin story 3'], 'one story per source');
  assert.ok(list.children.every((item) => item.tagEl.textContent === ''), 'market ticker tags are absent');
  assert.ok(list.children.every((item) => !item.hidden), 'all three stories remain visible');
  assert.equal(element('#news-count').textContent, '03');
  const breaking = element('#breaking-list').children;
  assert.equal(breaking.length, 3);
  assert.deepEqual(breaking.map((item) => item.tagEl.textContent), ['BREAKING', '', '']);
  const shown = () => element('#breaking-list').children.map((item) => item.pubDate);
  const current = shown();
  vm.runInContext(`feedCache.read = () => [{item: {title: 'Lagging tab story', pubDate: '${new Date(now - 7200000).toISOString()}'}, source: 'CoinDesk'}]; restoreBreaking()`, context);
  assert.deepEqual(shown(), current, 'an older saved list does not roll stories back');
  const feed = { name: 'Decrypt', hosts: ['decrypt.co'] };
  context.renderBreaking(stories.slice(1, 4).map((item) => ({ item, feed, time: Date.parse(item.pubDate) })));
  assert.deepEqual(element('#breaking-list').children.map((item) => item.tagEl.textContent), ['BREAKING', '', '']);
});

test('news restores saved stories immediately and retains newer cached stories through partial failures', async () => {
  const storage = new Map(), now = Date.now();
  const localStorage = { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) };
  const items = [{ title: 'Bitcoin newest', pubDate: new Date(now - 60000).toISOString(), link: 'https://news.google.com/new' }];
  function launch(mode) {
    const elements = new Map();
    const node = () => ({
      className: '', textContent: '', children: [],
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      querySelector(selector) { return selector === '.headline' ? this.children.find((child) => child.className?.includes('headline')) : null; },
      querySelectorAll() { return this.children.filter((child) => child.className?.includes('headline')); },
      set innerHTML(value) { this.html = value; }, get content() { return { textContent: this.html }; }
    });
    const context = vm.createContext({
      document: { addEventListener() {}, querySelector: (key) => elements.get(key) || elements.set(key, node()).get(key), createElement: node },
      localStorage, AbortSignal, URL, Intl, console, setInterval() {},
      fetch: async (url) => {
        if (mode === 'offline' || (mode === 'partial' && !url.includes('decrypt'))) return { ok: false, status: 429 };
        const result = mode === 'partial' ? [{ title: 'Older source story', pubDate: new Date(now - 3600000).toISOString() }]
          : decodeURIComponent(decodeURIComponent(url)).includes('when:1d') ? items : [{ ...items[0], title: 'Rates newest' }];
        return { ok: true, json: async () => ({ status: 'ok', items: result }) };
      }
    });
    vm.runInContext(fs.readFileSync(require.resolve('./feed-cache.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(require.resolve('./feeds.js'), 'utf8'), context);
    return { context, elements };
  }
  const first = launch('online');
  first.context.onTopAssets(['BTC']);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(first.elements.get('#news-count').textContent, '01');
  const cachedNews = JSON.parse(storage.get('wickbreaker-market-news-v1'));
  cachedNews[0].symbols = Array.from({ length: 12 }, (_, i) => `COIN${i}`);
  storage.set('wickbreaker-market-news-v1', JSON.stringify(cachedNews));
  const second = launch('offline');
  assert.equal(second.elements.get('#news-count').textContent, '01', 'market headlines restored before network resolves');
  assert.equal(vm.runInContext('marketEntries[0].symbols.length', second.context), 10, 'restored stories retain up to ten ticker matches');
  assert.equal(second.elements.get('#news-updated').textContent, '');
  assert.doesNotMatch(second.elements.get('#news-list').children[0].timeEl.textContent, /cached/i);
  assert.equal(second.elements.get('#breaking-list').children.length, 1, 'breaking headlines restored immediately');
  assert.doesNotMatch(second.elements.get('#breaking-list').children[0].timeEl.textContent, /cached/i);
  second.context.onTopAssets(['BTC']);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(second.elements.get('#news-list').children.length, 1, 'rate limit does not clear cached headlines');
  assert.equal(second.elements.get('#news-updated').textContent, '', 'cached headlines do not display a retry label');
  assert.equal(second.elements.get('#breaking-list').children.length, 1);
  const partial = launch('partial');
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(partial.elements.get('#breaking-list').children.length, 2, 'newer cached news survives partial source responses');
  assert.doesNotMatch(partial.elements.get('#breaking-list').children[0].timeEl.textContent, /cached/i);
});

test('one random referral promotion shares the dashboard headline styling', () => {
  const html = fs.readFileSync(require.resolve('./index.html'), 'utf8');
  const title = html.match(/<div class="intro-title">([\s\S]*?)<\/div>/)[1];
  assert.match(title, /<h1>See the whole <span>picture\.<\/span><\/h1>[\s\S]*<div class="intro-promotions">/);
  const section = html.match(/<div class="intro-promotions">([\s\S]*?)<\/div>/)[1];
  const links = [...section.matchAll(/<a class="intro-promo" href="([^"]+)" target="_blank" rel="noopener noreferrer"( hidden)?>([^<]+)<\/a>/g)];
  assert.deepEqual(links.map((link) => link[3]), [
    'Top DEX · HyperLiquid ↗', 'Smart Money · BasedApp ↗', 'Top Prop · BreakoutProp ↗',
    'Smart · Propr ↗', 'Top CEX/Prop · Kraken ↗', 'Smart Trade · HyperDash ↗'
  ]);
  assert.equal(links.filter((link) => !link[2]).length, 1);
  const script = fs.readFileSync(require.resolve('./promotions.js'), 'utf8');
  for (let selected = 0; selected < links.length; selected++) {
    const promotions = links.map(() => ({ hidden: false }));
    vm.runInNewContext(script, { document: { addEventListener() {}, querySelectorAll: () => promotions }, Math: { random: () => (selected + 0.5) / links.length, floor: Math.floor } });
    assert.deepEqual(promotions.map((item) => item.hidden), promotions.map((_, index) => index !== selected));
  }
});

test('market news shows referral fallback until headlines are available', async () => {
  const html = fs.readFileSync(require.resolve('./index.html'), 'utf8');
  const fallback = html.match(/<div class="news-fallback">([\s\S]*?)<\/div>/)[1];
  for (const [label, url] of [
    ['Breakout Prop', 'https://portal.breakoutprop.com/buy-evaluation?ref=C371580'],
    ['Propr', 'https://app.propr.xyz/r/CR2140'],
    ['Kraken Pro', 'https://proinvite.kraken.com/9f1e/f3vjjywb'],
    ['Hyperdash', 'https://hyperdash.com/join/benanh'],
    ['BasedApp', 'https://app.based.one/r/CR2140'],
    ['HyperLiquid', 'https://app.hyperliquid.xyz/join/CR2140']
  ]) {
    assert.ok(fallback.includes(`href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`));
  }
  const elements = new Map(), placeholder = { className: 'news-fallback' };
  function node() {
    return {
      className: '', textContent: '', children: [],
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      querySelector(selector) { return selector === '.headline' ? this.children.find(child => child.className?.includes('headline')) : null; },
      querySelectorAll() { return this.children.filter(child => child.className?.includes('headline')); },
      set innerHTML(value) { this.html = value; }, get content() { return { textContent: this.html }; }
    };
  }
  const element = key => elements.get(key) || elements.set(key, node()).get(key);
  element('#news-list').children = [placeholder];
  let mode = 'offline';
  const context = vm.createContext({
    document: { addEventListener() {}, querySelector: element, createElement: node },
    fetch: async () => mode === 'offline' ? { ok: false, status: 429 } : {
      ok: true, json: async () => ({ status: 'ok', items: mode === 'match'
        ? [{ title: 'Bitcoin rises', pubDate: new Date().toISOString(), link: 'https://news.google.com/story' }] : [] })
    },
    AbortSignal, URL, Intl, console, setInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feed-cache.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./feeds.js'), 'utf8'), context);
  context.onTopAssets(['BTC']);
  await new Promise(setImmediate);
  assert.equal(element('#news-list').children[0], placeholder, 'failure retains the fallback');
  assert.equal(element('#news-updated').textContent, 'Retrying…');
  mode = 'empty';
  await vm.runInContext('loadNews()', context);
  assert.equal(element('#news-list').children[0], placeholder, 'empty results retain the fallback');
  assert.equal(element('#news-updated').textContent, 'No matching headlines');
  mode = 'match';
  await vm.runInContext('loadNews()', context);
  assert.match(element('#news-list').children[0].className, /headline/);
  assert.equal(element('#news-count').textContent, '01');
  mode = 'empty';
  await vm.runInContext('loadNews()', context);
  assert.match(element('#news-list').children[0].className, /headline/, 'existing headlines remain visible');
});

test('liquidations keep only $10k+ events from Hyperliquid, Bybit and Bitget', async () => {
  const html = fs.readFileSync(require.resolve('./index.html'), 'utf8');
  assert.doesNotMatch(html, /id="liquidation-count"|SHOWN/);
  function node() {
    return {
      textContent: '', children: [], dataset: {}, attributes: {}, classList: { toggle() {} },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, callback) { this.handler = callback; }
    };
  }
  const elements = new Map();
  const sockets = [], sent = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 1; this.handlers = {}; sockets.push(this); }
    addEventListener(name, callback) { this.handlers[name] = callback; }
    send(message) { sent.push([this.url, message]); }
  }
  const now = Date.now();
  const context = vm.createContext({
    document: { addEventListener() {}, querySelector: (selector) => elements.get(selector) || elements.set(selector, node()).get(selector), querySelectorAll: () => [], createElement: node },
    WebSocket: FakeSocket, AbortSignal, URL, Intl, console, setInterval() {}, setTimeout() {}, clearInterval() {},
    fetch: async (url) => {
      if (url.includes('bybit')) return { ok: true, json: async () => ({ retCode: 0, result: { list: [
        { symbol: 'ETHUSDT', turnover24h: '5' }, { symbol: 'TSLAUSDT', turnover24h: '9' }, { symbol: 'BTCUSD', turnover24h: '99' }, { symbol: 'DEADUSDT', turnover24h: '0' }] } }) };
      throw new Error('offline');
    }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feed-cache.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./arcade/events.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./key-levels.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./liquidations.js'), 'utf8'), context);
  context.onTopLiquidationAssets(['TSLA', 'ETH', 'BTC']);
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);

  const bitget = sockets.find((socket) => socket.url.includes('bitget')), bybit = sockets.find((socket) => socket.url.includes('bybit'));
  bitget.handlers.open();
  bybit.handlers.open();
  bybit.handlers.message({ data: JSON.stringify({ op: 'subscribe', success: true, req_id: 'batch:TSLAUSDT,ETHUSDT' }) });
  assert.deepEqual(sent.filter(([url]) => url.includes('bybit')).map(([, message]) => JSON.parse(message).args), [['allLiquidation.TSLAUSDT', 'allLiquidation.ETHUSDT']],
    'Bybit subscribes to USDT symbols by turnover, including stock-linked ones');
  const message = (data) => ({ data: JSON.stringify(data) });
  bitget.handlers.message(message({ arg: { instType: 'usdt-futures', topic: 'liquidation' }, data: [
    { symbol: 'TSLAUSDT', side: 'buy', price: '300', amount: '15000', ts: String(now) },
    { symbol: 'BTCUSDT', side: 'sell', price: '50000', amount: '9999', ts: String(now) }] }));
  bybit.handlers.message(message({ topic: 'allLiquidation.ETHUSDT', data: [
    { T: now - 1000, s: 'ETHUSDT', S: 'Sell', v: '10', p: '2500' }, { T: now - 1000, s: 'ETHUSDT', S: 'Sell', v: '1', p: '2500' }] }));
  bybit.handlers.message(message({ topic: 'allLiquidation.ETHUSDT', data: [{ T: now - 1000, s: 'ETHUSDT', S: 'Sell', v: '10', p: '2500' }] }));
  const list = elements.get('#liquidation-list');
  assert.equal(list.children.length, 2, 'sub-$10k and duplicate events are dropped');
  const line = (row) => row.children[0].children;
  assert.equal(line(list.children[0])[0], '🔴 #TSLA Liquidated Long: $15K at ');
  assert.equal(line(list.children[0])[1].textContent, '$300');
  assert.equal(line(list.children[0])[1].className, 'liq-price');
  assert.match(list.children[0].className, /long/);
  assert.equal(line(list.children[0])[2], ' on ');
  assert.equal(line(list.children[0])[3].textContent, 'BitGet');
  assert.equal(line(list.children[0]).length, 4);
  assert.equal(list.children[0].children.at(-1).dateTime, new Date(now).toISOString());
  assert.equal(list.children[0].children.at(-1).textContent, new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  assert.match(line(list.children[0])[3].href, /^https:\/\/www\.bitget\.com\/futures\/usdt\/TSLAUSDT/);
  assert.equal(line(list.children[1])[0], '🟢 #ETH Liquidated Short: $25K at ');
  assert.equal(line(list.children[1])[1].textContent, '$2,500');
  assert.match(list.children[1].className, /short/);
  assert.match(elements.get('#liquidation-status').textContent, /Bybit LIVE \(2 symbols\) · 2 seen · Bitget LIVE · 2 seen/);
  assert.equal(line(list.children[1])[3].textContent, 'ByBit');
  assert.match(line(list.children[1])[3].href, /^https:\/\/www\.bybit\.com\//);
  const imminent = context.liqRow({ exchange: 'Bybit', symbol: 'ETHUSDT', coin: 'ETH', side: 'SHORT', price: 2500,
    notional: 25000, time: now, imminent: true, distance: 0.1, liquidationPrice: 2499 }, false);
  assert.match(imminent.className, /short/);
  assert.equal(imminent.children[0].children[1].textContent, '$2,499');
  assert.equal(imminent.children[0].children[1].className, 'liq-price');
  assert.equal(imminent.children[0].children[2], ')');
  assert.equal(imminent.children[0].children[4].textContent, 'ByBit');
  assert.equal(imminent.children.at(-1).dateTime, new Date(now).toISOString());
});

test('liquidation cache restores dated events, omits imminent alerts, and deduplicates replayed events', () => {
  const storage = new Map(), now = Date.now();
  const localStorage = { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) };
  function launch() {
    const elements = new Map();
    const node = () => ({ className: '', children: [], classList: { toggle() {} }, append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = items; } });
    const context = vm.createContext({
      document: { addEventListener() {}, querySelector: (key) => elements.get(key) || elements.set(key, node()).get(key), querySelectorAll: () => [], createElement: node },
      localStorage, URL, Intl, AbortSignal, console: { warn() {} }, setInterval() {}, setTimeout() {}, clearInterval() {},
      WebSocket: class { addEventListener() {} }, fetch: async () => { throw new Error('offline'); }
    });
    for (const file of ['./feed-cache.js', './arcade/events.js', './liquidations.js']) vm.runInContext(fs.readFileSync(require.resolve(file), 'utf8'), context);
    context.onTopLiquidationAssets(['HYPE', 'ETH', 'BTC', 'SOL', ...Array.from({ length: 22 }, (_, i) => `COIN${i}`)]);
    return { context, elements };
  }
  const first = launch();
  const event = { exchange: 'Hyperliquid', symbol: 'HYPE', coin: 'HYPE', side: 'LONG', price: 60.53, notional: 16240, time: now - 1000 };
  first.context.addLiquidation(event);
  first.context.addLiquidation({ ...event, imminent: true, user: '0x1', distance: 0.1, liquidationPrice: 60.5 });
  const restored = launch(), list = restored.elements.get('#liquidation-list');
  assert.equal(list.children.length, 1, 'imminent estimates are not persisted');
  assert.equal(list.children[0].children.at(-1).textContent, new Date(event.time).toLocaleString());
  assert.equal(list.children[0].children.at(-1).dateTime, new Date(event.time).toISOString());
  assert.equal(list.children[0].children[0].children[2], ' on ');
  restored.context.addLiquidation(event);
  assert.equal(list.children.length, 1, 'replayed event is not duplicated');
  const line = list.children[0].children[0].children, link = line[3];
  assert.equal(line[0], '🔴 #HYPE Liquidated Long: $16.24K at ');
  assert.equal(line[1].textContent, '$60.53');
  assert.equal(link.href, 'https://app.hyperliquid.xyz/join/CR2140');
  for (let i = 0; i < 22; i++) first.context.addLiquidation({ ...event, symbol: `COIN${i}`, coin: `COIN${i}`, time: now - 100 + i });
  const latest = first.elements.get('#liquidation-list');
  assert.equal(latest.children.length, 20);
  assert.match(latest.children[0].children[0].children[0], /COIN21/);
  assert.match(latest.children[19].children[0].children[0], /COIN2 /);
  assert.match(latest.children[0].className, /new-item/);
  const highlighted = latest.children[0];
  first.context.liqRender();
  assert.equal(latest.children[0], highlighted, 'status redraws preserve the in-progress animation');
  const cappedRestore = launch();
  assert.equal(cappedRestore.elements.get('#liquidation-list').children.length, 20);
  assert.ok(cappedRestore.elements.get('#liquidation-list').children.every((row) => !row.className.includes('new-item')));
  restored.context.addLiquidation({ ...event, symbol: 'ETH', coin: 'ETH', time: now });
  const merged = launch().elements.get('#liquidation-list');
  assert.equal(merged.children.length, 20, 'a stale tab does not overwrite newer events saved by another tab');
  assert.match(merged.children[0].children[0].children[0], /ETH/);
  for (const [exchange, symbol] of [['Bybit', 'BTCUSDT'], ['Bitget', 'SOLUSDT']]) {
    first.context.addLiquidation({ ...event, exchange, symbol, coin: symbol.slice(0, -4), time: now - 2000 });
  }
  const separate = launch();
  assert.equal(separate.elements.get('#liquidation-list').children.length, 20, 'combined feed shows only twenty');
  const cachedExchanges = new Set(JSON.parse(storage.get('wickbreaker-liquidations-v1')).map(row => row.exchange));
  assert.deepEqual([...cachedExchanges].sort(), ['Bitget', 'Bybit', 'Hyperliquid'], 'each exchange retains recent events');
});

test('feed cache handles corrupt data and unavailable storage without blocking feeds', () => {
  const warnings = [], localStorage = { getItem: () => '{', setItem: () => { throw new Error('denied'); } };
  const context = vm.createContext({ localStorage, console: { warn: (...args) => warnings.push(args) } });
  vm.runInContext(fs.readFileSync(require.resolve('./feed-cache.js'), 'utf8'), context);
  assert.equal(vm.runInContext("feedCache.read('broken')", context), null);
  assert.doesNotThrow(() => vm.runInContext("feedCache.write('key', [])", context));
  assert.equal(warnings.length, 2);
});

test('bybit retries a rejected batch per symbol and falls back to a built-in list', async () => {
  const elements = new Map(), sockets = [], sent = [];
  const node = () => ({ textContent: '', children: [], dataset: {}, classList: { toggle() {} }, append() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {} });
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 1; this.handlers = {}; sockets.push(this); }
    addEventListener(name, callback) { this.handlers[name] = callback; }
    send(message) { sent.push([this.url, JSON.parse(message)]); }
  }
  const context = vm.createContext({
    document: { addEventListener() {}, querySelector: (selector) => elements.get(selector) || elements.set(selector, node()).get(selector), querySelectorAll: () => [], createElement: node },
    WebSocket: FakeSocket, AbortSignal, URL, Intl, console: { warn() {} }, setInterval() {}, setTimeout() {}, clearInterval() {},
    fetch: async () => { throw new Error('blocked'); }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feed-cache.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./arcade/events.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./key-levels.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./liquidations.js'), 'utf8'), context);
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  const bybit = sockets.find((socket) => socket.url.includes('bybit'));
  bybit.handlers.open();
  const batch = sent.filter(([url]) => url.includes('bybit')).map(([, body]) => body);
  assert.equal(batch.length, 1, '30 built-in symbols fit one batch');
  assert.match(batch[0].req_id, /^batch:BTCUSDT,/);
  bybit.handlers.message({ data: JSON.stringify({ op: 'subscribe', success: false, req_id: batch[0].req_id, ret_msg: 'bad' }) });
  const singles = sent.filter(([url]) => url.includes('bybit')).slice(1).map(([, body]) => body.req_id);
  assert.equal(singles.length, 30);
  assert.equal(singles[0], 'single:BTCUSDT');
  bybit.handlers.message({ data: JSON.stringify({ op: 'subscribe', success: true, req_id: 'single:BTCUSDT' }) });
  assert.match(elements.get('#liquidation-status').textContent, /Bybit LIVE \(1 symbols, built-in list\)/);
});

test('imminent liquidations alert within 0.5% of the live price', async () => {
  const noop = () => ({ textContent: '', classList: { toggle() {} }, append() {}, replaceChildren() {}, addEventListener() {}, setAttribute() {} });
  const context = vm.createContext({
    document: { addEventListener() {}, querySelector: noop, querySelectorAll: () => [], createElement: noop },
    WebSocket: class { addEventListener() {} send() {} }, AbortSignal, URL, Intl, console: { warn() {} }, setInterval() {}, setTimeout() {}, clearInterval() {},
    fetch: async () => { throw new Error('offline'); }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feed-cache.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./arcade/events.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./key-levels.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./liquidations.js'), 'utf8'), context);
  const asked = [], alerts = [];
  const pos = (coin, szi, liquidationPx) => ({ position: { coin, szi: String(szi), liquidationPx: String(liquidationPx) } });
  context.scanner = vm.runInContext('createImminentScanner', context)({
    fetchState: async (user, dex) => { asked.push([user, dex]); return { assetPositions: [
      pos('xyz:NVDA', 25000, '125.1882'), pos('xyz:AMD', 500, '100'), pos('xyz:TSLA', -100, '301'), pos('xyz:GOOG', 10, '125.5'), pos('xyz:META', 100000, '299.9')] }; },
    onAlert: (alert) => alerts.push(alert)
  });
  const scanner = context.scanner;
  scanner.setMark('xyz:NVDA', 125.5); scanner.setMark('xyz:AMD', 125); scanner.setMark('xyz:TSLA', 300); scanner.setMark('xyz:GOOG', 125.5); scanner.setMark('xyz:META', 295);
  scanner.addUser('0xabc', 'xyz:NVDA', 50000);
  await scanner.tick();
  assert.deepEqual(asked, [['0xabc', 'xyz']], 'builder positions are queried with their DEX');
  assert.deepEqual(alerts.map((alert) => alert.coin).sort(), ['NVDA', 'TSLA'], 'far, passed and sub-$10k positions are skipped');
  assert.equal(alerts[0].side, 'LONG');
  scanner.setMark('xyz:NVDA', 125.4);
  assert.equal(alerts.length, 2, 'cooldown prevents repeat alerts');
});

test('hyperliquid liquidations split into small fills are summed and reported once', async () => {
  const elements = new Map(), sockets = [], timers = [], rows = [];
  const node = () => ({ textContent: '', children: [], dataset: {}, classList: { toggle() {} }, append(...items) { this.children.push(...items); }, replaceChildren(...items) { rows.splice(0, rows.length, ...items); }, setAttribute() {}, addEventListener() {} });
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 1; this.handlers = {}; sockets.push(this); }
    addEventListener(name, callback) { this.handlers[name] = callback; }
    send() {}
  }
  const user = '0x' + 'a'.repeat(40), maker = '0x' + 'b'.repeat(40), now = Date.now();
  const fills = [1, 2, 3, 4].map((tid) => ({ coin: 'META', tid, side: 'A', px: '640', sz: '20', time: now, liquidation: { liquidatedUser: user } }));
  const context = vm.createContext({
    document: { addEventListener() {}, querySelector: (selector) => elements.get(selector) || elements.set(selector, node()).get(selector), querySelectorAll: () => [], createElement: node },
    WebSocket: FakeSocket, AbortSignal, URL, Intl, console: { warn() {} }, setTimeout() {}, clearInterval() {},
    setInterval: (callback) => timers.push(callback),
    fetch: async (url, options) => {
      const body = JSON.parse(options?.body || '{}');
      if (body.type === 'perpDexs') return { ok: true, json: async () => [] };
      if (body.type === 'metaAndAssetCtxs') return { ok: true, json: async () => [{ universe: [{ name: 'META' }] }, [{ dayNtlVlm: '1' }]] };
      if (body.type === 'userFillsByTime') return { ok: true, json: async () => fills };
      throw new Error('offline');
    }
  });
  vm.runInContext(fs.readFileSync(require.resolve('./feed-cache.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./arcade/events.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./key-levels.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./liquidations.js'), 'utf8'), context);
  context.onTopLiquidationAssets(['META']);
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  const hl = sockets.find((socket) => socket.url.includes('hyperliquid'));
  hl.handlers.open();
  // Each trade is $12.8k only in aggregate with the others; none alone reaches $10k.
  const trades = fills.map((fill) => ({ coin: 'META', tid: fill.tid, side: 'A', px: '640', sz: '5', time: now, users: [maker, user] }));
  hl.handlers.message({ data: JSON.stringify({ channel: 'trades', data: trades }) });
  for (let i = 0; i < 5; i++) { timers.forEach((callback) => callback()); await new Promise(setImmediate); }
  assert.equal(rows.length, 1, 'one aggregated liquidation row');
  assert.equal(rows[0].children[0].children[0], '🔴 #META Liquidated Long: $51.2K at ');
  assert.equal(rows[0].children[0].children[1].textContent, '$640');
  assert.equal(rows[0].children[0].children[2], ' on ');
});

function liquidationContext(extra = {}) {
  const noop = () => ({ textContent: '', classList: { toggle() {} }, append() {}, replaceChildren() {}, addEventListener() {}, setAttribute() {} });
  const context = vm.createContext({
    document: { addEventListener() {}, querySelector: noop, querySelectorAll: () => [], createElement: noop },
    WebSocket: class { addEventListener() {} send() {} close() {} }, AbortSignal, URL, Intl, console: { warn() {} }, setInterval() {}, setTimeout() {}, clearInterval() {},
    fetch: async () => { throw new Error('offline'); }, ...extra
  });
  for (const file of ['./feed-cache.js', './arcade/events.js', './key-levels.js', './liquidations.js']) vm.runInContext(fs.readFileSync(require.resolve(file), 'utf8'), context);
  context.onTopLiquidationAssets(['BTC', 'ETH', 'SOL', 'XAU']);
  return context;
}

test('mobile liquidation panel refreshes and resumes stale feeds when scrolled into view', () => {
  const elements = new Map(), panel = {}, observer = {};
  const node = () => ({ textContent: '', children: [], classList: { toggle() {} }, append() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {} });
  let visibility = 'visible', reconnects = 0, renders = 0;
  const context = liquidationContext({
    document: {
      get visibilityState() { return visibility; },
      addEventListener() {},
      querySelector(selector) {
        if (selector === '.liquidation-panel') return panel;
        if (!elements.has(selector)) elements.set(selector, node());
        return elements.get(selector);
      },
      querySelectorAll: () => [],
      createElement: node
    },
    IntersectionObserver: class {
      constructor(callback) { observer.callback = callback; }
      observe(target) { observer.target = target; }
    }
  });
  assert.equal(observer.target, panel);
  vm.runInContext(`liqReconnectors.push({expectsTraffic: true, silentMs: () => 30000, reconnect: () => reconnectCount++})`, context);
  context.reconnectCount = 0;
  context.liqRender = () => { renders++; };
  observer.callback([{ isIntersecting: true }]);
  assert.equal(context.reconnectCount, 1, 'stale sockets reconnect when panel becomes visible');
  assert.equal(renders, 1, 'visible panel forces a fresh render');
  observer.callback([{ isIntersecting: false }]);
  visibility = 'hidden';
  observer.callback([{ isIntersecting: true }]);
  assert.equal(context.reconnectCount, 1, 'hidden tabs do not reconnect');
  visibility = 'visible';
  observer.callback([{ isIntersecting: true }]);
  assert.equal(context.reconnectCount, 2, 'scrolling back to the panel resumes feeds again');
});

test('liquidation rate labels a single hot ticker, the whole market, or low volatility', () => {
  const context = liquidationContext();
  const now = Date.now();
  const log = (coin, count, notional, ago = 1000) => Array.from({ length: count }, () => ({ exchange: 'Bybit', coin, notional, time: now - ago }));
  const run = entries => JSON.parse(vm.runInContext(`JSON.stringify(liqVolatility(${JSON.stringify(entries)}, ${now}))`, context));
  assert.equal(run(log('BTC', 2, 20000)).level, 'LOW');
  assert.equal(run(log('BTC', 3, 20000, 10 * 60000)).level, 'LOW', 'old liquidations are ignored');
  assert.deepEqual([run(log('XAU', 5, 20000)).level, run(log('XAU', 5, 20000)).coin], ['HIGH', 'XAU']);
  const broad = [...log('BTC', 5, 100000), ...log('ETH', 4, 100000), ...log('SOL', 4, 100000)];
  assert.deepEqual([run(broad).level, run(broad).coin], ['HIGH', null], 'no single ticker dominates a market-wide spike');
  const longs = log('BTC', 3, 20000).map(entry => ({ ...entry, side: 'LONG' }));
  const shorts = log('BTC', 2, 100000).map(entry => ({ ...entry, side: 'SHORT' }));
  assert.equal(run([...longs, ...shorts]).side, 'LONG', 'color follows event count, not notional');
  assert.equal(run([...longs.slice(0, 2), ...shorts]).side, null, 'equal event counts are neutral');
  assert.equal(run([...longs.slice(0, 2), ...shorts, shorts[0]]).side, 'SHORT');
  assert.equal(run([...longs, { ...shorts[0], notional: 400000 }, ...log('ETH', 5, 20000).map(entry => ({ ...entry, side: 'SHORT' }))]).side, 'LONG',
    'other tickers do not affect the named ticker direction');
  assert.equal(run([...longs.map(entry => ({ ...entry, exchange: 'Bybit' })), ...shorts.map(entry => ({ ...entry, exchange: 'Bitget' }))]).side, 'LONG', 'volatility combines exchanges');
  assert.equal(run(broad).side, null, 'market-wide high volatility has no ticker direction');
});

test('liquidations follow the current top tickers including restored rows and volatility', () => {
  const elements = new Map(), storage = new Map(), now = Date.now();
  const cached = { exchange: 'Bybit', symbol: 'ETHUSDT', coin: 'ETH', side: 'LONG', price: 2500, notional: 20000, time: now };
  storage.set('wickbreaker-liquidations-v1', JSON.stringify([cached]));
  const node = () => ({ textContent: '', children: [], classList: { toggle() {} }, append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = items; }, addEventListener() {}, setAttribute() {} });
  const context = liquidationContext({
    document: { addEventListener() {}, querySelector: key => elements.get(key) || elements.set(key, node()).get(key), querySelectorAll: () => [], createElement: node },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) }
  });
  context.onTopLiquidationAssets([]);
  assert.equal(elements.get('#liq-volatility').textContent, 'WAITING FOR TOP TICKERS');
  context.addLiquidation({ ...cached, symbol: 'BTCUSDT', coin: 'BTC' });
  assert.equal(vm.runInContext('liqState.rows.length', context), 1, 'cached rows survive while rankings are unavailable');
  context.onTopLiquidationAssets(['ETH']);
  assert.equal(vm.runInContext('liqState.rows[0].coin', context), 'ETH', 'matching cached events appear once rankings load');
  context.onTopLiquidationAssets(['BTC']);
  assert.equal(elements.get('#liquidation-list').children.length, 1, 'empty-state message replaces unmatched cache');
  assert.match(elements.get('#liquidation-list').children[0].textContent, /No top-ticker/);
  for (let i = 0; i < 4; i++) context.addLiquidation({ ...cached, symbol: 'BTCUSDT', coin: 'BTC', time: now - i });
  context.addLiquidation(cached);
  assert.equal(vm.runInContext('liqState.rows.length', context), 5, 'off-list incoming events are ignored but earlier rows are retained');
  assert.ok(JSON.parse(storage.get('wickbreaker-liquidations-v1')).some(row => row.coin === 'ETH'), 'persisting new events keeps cached former top tickers');
  assert.equal(elements.get('#liq-volatility').textContent, 'HIGH VOLATILITY ON $BTC');
  context.addLiquidation({ ...cached, symbol: 'BTCUSDT', coin: 'BTC', imminent: true, user: '0x1', distance: 0.1, liquidationPrice: 2499 });
  context.onTopLiquidationAssets(['ETH']);
  assert.equal(elements.get('#liq-volatility').textContent, 'LOW VOLATILITY', 'old ticker cannot influence volatility');
  assert.equal(vm.runInContext('liqState.rows.some(row => row.coin === "BTC")', context), true, 'rows survive a ticker leaving the ranking');
  assert.equal(vm.runInContext('liqState.rows.some(row => row.imminent)', context), false, 'imminent estimates are discarded when a ticker leaves');
  context.onTopLiquidationAssets(['BTC']);
  assert.equal(elements.get('#liquidation-list').children.length, 4, 'recent rows reappear when a ticker returns');
  context.onTopLiquidationAssets(['ETH']);
  context.addLiquidation({ ...cached, time: now + 1 });
  assert.equal(vm.runInContext('liqState.rows[0].coin', context), 'ETH');
  context.onTopLiquidationAssets([]);
  assert.equal(elements.get('#liq-volatility').textContent, 'WAITING FOR TOP TICKERS');
});

test('new high and low level markers have distinct directions and colors', () => {
  const node = () => ({ children: [], append(...items) { this.children.push(...items); } });
  const context = liquidationContext({ document: { addEventListener() {}, querySelector: () => ({ textContent: '', classList: { toggle() {} }, replaceChildren() {} }), querySelectorAll: () => [], createElement: node } });
  const event = { exchange: 'Bybit', symbol: 'BTCUSDT', coin: 'BTC', side: 'LONG', price: 100, notional: 10000, time: Date.now() };
  for (const [label, marker, name] of [['New Daily/Weekly High', '▲', 'high'], ['New Daily/Weekly Low', '▼', 'low'], ['Daily Low', '▼', 'low'], ['Weekly High', '▲', 'high'], ['Daily Open', '📌', null], ['Daily High / Weekly Low', '📌', null]]) {
    const row = context.liqRow({ ...event, keyLevel: `Key Levels: ${label} at $100` }, false);
    const pin = row.children[1].children[0];
    assert.equal(pin.textContent, marker);
    assert.equal(pin.className, `liq-level-pin${name ? ` ${name}` : ''}`);
  }
  const cached = context.liqCachedRows([{ ...event, keyLevel: 'Key Levels: New Daily/New Weekly High at $100' }]);
  assert.equal(cached[0].keyLevel, 'Key Levels: New Daily/Weekly High at $100');
  assert.equal(context.liqRow(cached[0], false).children[1].children[0].textContent, '▲');
  const css = fs.readFileSync(require.resolve('./dashboard.css'), 'utf8');
  assert.match(css, /\.liq-level-pin\.high\{color:var\(--lime\)\}/);
  assert.match(css, /\.liq-level-pin\.low\{color:#ff8a7a\}/);
});

test('15-minute RSI uses Wilder smoothing and strict alert thresholds', () => {
  const context = liquidationContext();
  for (const [value, expected] of [[100, 'Extreme Overbought'], [90.1, 'Extreme Overbought'], [90, 'Overbought'], [75.01, 'Overbought'], [75, ''], [25, ''], [24.99, 'Oversold'], [15, 'Oversold'], [14.99, 'Extreme Oversold'], [0, 'Extreme Oversold']]) {
    const text = context.liqRsiText(value);
    if (expected) assert.ok(text.endsWith(expected), `${value}: ${text}`);
    else assert.equal(text, '');
  }
  assert.equal(context.liqRsiText(75.0001), '15m RSI at ≈ 75.0001, Overbought');
  assert.equal(context.liqRsiText(14.9999), '15m RSI at ≈ 14.9999, Extreme Oversold');
  const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64, 46.21, 46.25, 45.71, 46.45, 45.78, 45.35, 44.03, 44.18, 44.22, 44.57, 43.42, 42.66, 43.13];
  const interval = 15 * 60000, start = 1700000100000;
  const candles = closes.map((close, i) => ({ time: start + i * interval, close }));
  const end = start + closes.length * interval;
  assert.ok(Math.abs(context.liqCalculateRsi(candles, end) - 37.77) < 0.02);
  assert.equal(context.liqCalculateRsi(Array.from({ length: 15 }, (_, i) => ({ time: start + i * interval, close: 10 })), start + 15 * interval), 50);
  assert.throws(() => context.liqCalculateRsi(candles.slice(0, -1), end), /incomplete/);
  assert.throws(() => context.liqCalculateRsi(candles.filter((_, i) => i !== 4), end), /incomplete/);
  assert.equal(context.liqCalculateRsi([...candles, { time: end, close: 9999 }], end), context.liqCalculateRsi(candles, end), 'open candle is excluded');
  const atHigherPrice = context.liqCalculateRsi(candles, end, 50);
  const atLowerPrice = context.liqCalculateRsi(candles, end, 40);
  assert.ok(atHigherPrice > atLowerPrice, 'the liquidation execution price changes the event-time RSI');
  assert.equal(context.liqCalculateRsi(candles, end, 50), context.liqCalculateRsi([...candles, { time: end, close: 1000 }], end, 50), 'future candle close is never used');
  assert.throws(() => context.liqCalculateRsi(candles, end, 0), /Invalid liquidation price/);
});

test('key-level RSI is fetched for its exchange, displayed, cached and shared', async () => {
  const interval = 15 * 60000, now = Date.now(), end = Math.floor(now / interval) * interval;
  const requests = [], storage = new Map(), elements = new Map();
  const node = () => ({ textContent: '', children: [], classList: { toggle() {} }, append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = items; }, addEventListener() {}, setAttribute() {} });
  const context = liquidationContext({
    document: { addEventListener() {}, querySelector: key => elements.get(key) || elements.set(key, node()).get(key), querySelectorAll: () => [], createElement: node },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    fetch: async (url, options) => {
      const body = JSON.parse(options?.body || '{}');
      if (body.type === 'candleSnapshot' && body.req.interval === '1d') {
        const today = Math.floor(Date.now() / 86400000) * 86400000;
        return { ok: true, json: async () => [{ t: today, o: '100', h: '100', l: '90' }] };
      }
      if (url.includes('/v5/market/kline')) {
        requests.push(url);
        const list = Array.from({ length: 20 }, (_, i) => [String(end - (20 - i) * interval), '0', '0', '0', String(80 + i)]);
        return { ok: true, json: async () => ({ retCode: 0, result: { list: list.reverse() } }) };
      }
      throw new Error('offline');
    }
  });
  context.addLiquidation({ exchange: 'Bybit', symbol: 'BTCUSDT', coin: 'BTC', side: 'LONG', price: 100, notional: 20000, time: now });
  for (let i = 0; i < 4; i++) await new Promise(setImmediate);
  const row = vm.runInContext('liqState.rows[0]', context);
  assert.equal(row.rsi, 100);
  assert.match(requests[0], /symbol=BTCUSDT&interval=15/);
  const level = elements.get('#liquidation-list').children[0].children[1];
  assert.equal(level.children[0].textContent, '▲');
  assert.match(level.children[1], /15m RSI at ≈ 100, Extreme Overbought/);
  assert.equal(JSON.parse(storage.get('wickbreaker-liquidations-v1'))[0].rsi, 100);
  const changedRsi = await context.loadLiquidationRsi({ exchange: 'Bybit', symbol: 'BTCUSDT', price: 95, time: now });
  assert.ok(changedRsi < 100, 'each event uses its own price despite sharing cached candles');
  assert.equal(requests.length, 1, 'concurrent alerts reuse the same candle snapshot');
  assert.equal(context.liqCachedRows(JSON.parse(storage.get('wickbreaker-liquidations-v1')))[0].rsi, 100);
  context.addLiquidation({ exchange: 'Bybit', symbol: 'BTCUSDT', coin: 'BTC', side: 'LONG', price: 95, notional: 20000, time: now + 1 });
  for (let i = 0; i < 4; i++) await new Promise(setImmediate);
  const second = elements.get('#liquidation-list').children[0].children[1];
  assert.match(second.textContent, /15m RSI at ≈ [\d.]+, Overbought/, 'RSI is shown even without a key level');
});

test('RSI reads Hyperliquid and Bitget candles for the event market', async () => {
  const interval = 15 * 60000, end = Math.floor(Date.now() / interval) * interval;
  const calls = [];
  const context = liquidationContext({ fetch: async (url, options) => {
    const body = JSON.parse(options?.body || '{}');
    if (body.type === 'candleSnapshot') {
      calls.push(body.req);
      return { ok: true, json: async () => Array.from({ length: 20 }, (_, i) => ({ t: end - (20 - i) * interval, c: 120 - i })) };
    }
    if (url.includes('api.bitget.com')) {
      calls.push(url);
      return { ok: true, json: async () => ({ code: '00000', data: Array.from({ length: 20 }, (_, i) => [end - (20 - i) * interval, 0, 0, 0, 120 - i]) }) };
    }
    throw new Error('offline');
  } });
  assert.equal(await context.loadLiquidationRsi({ exchange: 'Hyperliquid', symbol: 'xyz:TSLA', price: 100, time: end + 1000 }), 0);
  assert.equal(calls[0].coin, 'xyz:TSLA');
  assert.equal(calls[0].interval, '15m');
  assert.equal(await context.loadLiquidationRsi({ exchange: 'Bitget', symbol: 'BTCUSDT', price: 100, time: end + 1000 }), 0);
  assert.match(calls[1], /symbol=BTCUSDT&productType=USDT-FUTURES&granularity=15m/);
  await assert.rejects(context.loadLiquidationRsi({ exchange: 'Bitget', symbol: 'BADUSDT', price: 100, time: end - interval * 500 }), /incomplete/);
  await assert.rejects(context.loadLiquidationRsi({ exchange: 'Bitget', symbol: 'BTCUSDT', time: end }), /Invalid liquidation price/);
});

test('volatility label updates its full text color and clears it on a tie', () => {
  const elements = new Map();
  const node = () => ({
    textContent: '', classes: new Set(), children: [],
    classList: { toggle(name, enabled) { if (enabled) this.owner.classes.add(name); else this.owner.classes.delete(name); } },
    append() {}, replaceChildren(...children) { this.children = children; }, addEventListener() {}, setAttribute() {}
  });
  const get = selector => {
    if (!elements.has(selector)) {
      const el = node();
      el.classList.owner = el;
      elements.set(selector, el);
    }
    return elements.get(selector);
  };
  const context = liquidationContext({ document: { addEventListener() {}, querySelector: get, querySelectorAll: () => [], createElement: node } });
  vm.runInContext(`liqLog.push(...Array.from({ length: 4 }, () => ({coin: 'BTC', side: 'LONG', notional: 20000, time: Date.now(), exchange: 'Bybit'}))); liqRender()`, context);
  const label = get('#liq-volatility');
  assert.equal(label.textContent, 'HIGH VOLATILITY ON $BTC');
  assert.ok(label.classes.has('long'));
  assert.equal(label.classes.has('short'), false);
  vm.runInContext(`liqLog.push(...Array.from({ length: 4 }, () => ({coin: 'BTC', side: 'SHORT', notional: 20000, time: Date.now(), exchange: 'Bybit'}))); liqRender()`, context);
  assert.equal(label.classes.has('long'), false);
  assert.equal(label.classes.has('short'), false);
  vm.runInContext(`liqLog.push({coin: 'BTC', side: 'SHORT', notional: 20000, time: Date.now(), exchange: 'Bybit'}); liqRender()`, context);
  assert.ok(label.classes.has('short'));
  vm.runInContext(`liqLog.length = 0; liqRender()`, context);
  assert.equal(label.textContent, 'LOW VOLATILITY');
  assert.equal(label.classes.has('short'), false);
  const css = fs.readFileSync(require.resolve('./dashboard.css'), 'utf8');
  assert.match(css, /#liq-volatility\{text-align:right;/);
});

test('mobile resume defers reconnection and cancels it when hidden again', () => {
  const handlers = {}, document = { visibilityState: 'visible', addEventListener(name, fn) { handlers[name] = fn; },
    querySelector: () => ({ textContent: '', classList: { toggle() {} }, replaceChildren() {} }), querySelectorAll: () => [], createElement: () => ({}) };
  const timers = new Map();
  let nextTimer = 0;
  const context = liquidationContext({ document, setTimeout: (fn, delay) => { if (delay === 250) timers.set(++nextTimer, fn); return nextTimer; }, clearTimeout: (id) => timers.delete(id) });
  vm.runInContext('liqReconnectors.length = 0; var reconnects = 0; liqReconnectors.push({ expectsTraffic: true, silentMs: () => 0, reconnect: () => reconnects++ })', context);
  document.visibilityState = 'hidden';
  handlers.visibilitychange();
  vm.runInContext('liqHiddenAt = Date.now() - 16000', context);
  document.visibilityState = 'visible';
  handlers.visibilitychange();
  assert.equal(vm.runInContext('reconnects', context), 0);
  document.visibilityState = 'hidden';
  handlers.visibilitychange();
  assert.equal(timers.size, 0);
  vm.runInContext('liqHiddenAt = Date.now() - 16000', context);
  document.visibilityState = 'visible';
  handlers.visibilitychange();
  [...timers.values()][0]();
  assert.equal(vm.runInContext('reconnects', context), 1);
});

test('liquidation alerts name the key level they hit, without cents', async () => {
  const day = 86400000, today = Math.floor(Date.now() / day) * day;
  const candles = [{ t: today - day, o: 47500, h: 48200, l: 46800 }, { t: today, o: 47400, h: 47900, l: 47157.4 }];
  const context = liquidationContext({ fetch: async () => ({ ok: true, json: async () => candles.map((c) => ({ ...c, t: String(c.t) })) }) });
  vm.runInContext(`addLiquidation({ exchange: 'Hyperliquid', symbol: 'BTC', coin: 'BTC', side: 'LONG', price: 47176.4, notional: 64690, time: Date.now() })`, context);
  await new Promise((resolve) => setImmediate(resolve));
  const row = vm.runInContext('liqState.rows[0]', context);
  assert.match(row.keyLevel, /^Key Levels?: .*Low at \$47,157$/);
  assert.equal(vm.runInContext('liqPrice(47176.4)', context), '$47,176');
});

test('key levels cluster levels sharing a price and ignore distant ones', () => {
  const { computeKeyLevels, extendKeyLevels, matchKeyLevels, groupKeyLevels } = require('./key-levels.js');
  const day = 86400000, wednesday = Date.UTC(2026, 0, 7), monday = wednesday - 2 * day;
  const levels = computeKeyLevels([
    { t: monday, o: 100, h: 110, l: 95 }, { t: monday + day, o: 102, h: 108, l: 99 }, { t: wednesday, o: 101, h: 105, l: 95 }
  ], wednesday + 3600000);
  const get = (scope, kind) => levels.find((level) => level.scope === scope && level.kind === kind)?.value;
  assert.deepEqual([get('Daily', 'Low'), get('Weekly', 'Low'), get('Weekly', 'High'), get('Weekly', 'Open'), get('Previous Day', 'High')], [95, 95, 110, 100, 108]);
  assert.equal(get('Weekend', 'High'), undefined, 'an incomplete weekend is not reported');
  assert.equal(matchKeyLevels(95.05, levels).text, 'Key Levels: Daily/Weekly Low at $95.00');
  assert.equal(matchKeyLevels(104, levels), null);
  assert.equal(matchKeyLevels(111, extendKeyLevels(levels, 111)).text, 'Key Levels: New Daily/Weekly High at $111');
  assert.equal(matchKeyLevels(90, extendKeyLevels(levels, 90)).text, 'Key Levels: New Daily/Weekly Low at $90.00');
  assert.equal(matchKeyLevels(100, [{ scope: 'Daily', kind: 'High', value: 100, isNew: true }, { scope: 'Weekly', kind: 'High', value: 100 }]).text,
    'Key Levels: New Daily High / Weekly High at $100');
  assert.equal(matchKeyLevels(106, extendKeyLevels(levels, 106)).text, 'Key Level: New Daily High at $106');
  assert.equal(matchKeyLevels(100, [{ scope: 'Daily', kind: 'High', value: 100 }]).text, 'Key Level: Daily High at $100');
  const closeHighs = [
    { scope: 'Daily', kind: 'High', value: 100, isNew: true },
    { scope: 'Weekly', kind: 'High', value: 100.05, isNew: true },
    { scope: 'Weekend', kind: 'High', value: 99.95, isNew: true }
  ];
  assert.equal(matchKeyLevels(100, closeHighs).text, 'Key Levels: New Daily/Weekly/Weekend High at $100');
  const sunday = Date.UTC(2026, 0, 4, 12);
  const extendedWeekend = extendKeyLevels([{ scope: 'Daily', kind: 'High', value: 100 }, { scope: 'Weekly', kind: 'High', value: 100 },
    { scope: 'Weekend', kind: 'High', value: 100 }], 101, sunday);
  assert.equal(matchKeyLevels(101, extendedWeekend).text, 'Key Levels: New Daily/Weekly/Weekend High at $101');
  assert.equal(extendKeyLevels(levels, 110).find((level) => level.scope === 'Weekly' && level.kind === 'High').isNew, undefined);
  const grouped = groupKeyLevels([
    { scope: 'Previous Day', kind: 'High', value: 100 },
    { scope: 'Weekly', kind: 'High', value: 99.9 },
    { scope: 'Daily', kind: 'High', value: 96 },
    { scope: 'Daily', kind: 'Low', value: 95 },
    { scope: 'Weekly', kind: 'Low', value: 94.9 }
  ]);
  assert.equal(grouped.find((group) => group.kind === 'High').label, 'Previous Day/Weekly High');
  assert.equal(grouped.find((group) => group.kind === 'High').levels.length, 2);
  assert.equal(grouped.find((group) => group.kind === 'Low').label, 'Daily/Weekly Low');
  assert.ok(grouped[0].value >= grouped[1].value, 'grouped level rows are highest-first');
  assert.equal(groupKeyLevels([{ scope: 'Daily', kind: 'High', value: 100, isNew: true }, { scope: 'Weekly', kind: 'High', value: 99.9 }])[0].label,
    'New Daily / Weekly High');
});

test('promotion rotates to a different referral every 3-5 minutes', () => {
  const promotions = Array.from({ length: 6 }, () => ({ hidden: false })), timers = [];
  vm.runInNewContext(fs.readFileSync(require.resolve('./promotions.js'), 'utf8'), {
    document: { querySelectorAll: () => promotions }, Math, setTimeout: (callback, delay) => timers.push({ callback, delay })
  });
  const shown = () => promotions.findIndex((item) => !item.hidden);
  for (let i = 0; i < 20; i++) {
    const before = shown(), { callback, delay } = timers.pop();
    assert.ok(delay >= 180000 && delay <= 300000);
    callback();
    assert.notEqual(shown(), before);
    assert.equal(promotions.filter((item) => !item.hidden).length, 1);
  }
});
