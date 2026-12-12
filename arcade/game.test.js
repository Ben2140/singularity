'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('live trades drive the selected character without replaying or duplicating prints', async () => {
  const elements = new Map(), sockets = [], intervals = [], documentHandlers = {}, paints = [], gradients = [];
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      textContent: '', innerHTML: '', dataset: {}, handlers: {},
      classList: { toggle() {} }, setAttribute() {}, querySelector(selector) { return selector === '.tag' ? this.children.find(child => child.className === 'tag') : null; }, prepend(child) { child.parentNode = this; this.children.unshift(child); }, children: [],
      addEventListener(name, handler) { this.handlers[name] = handler; }
    });
    return elements.get(selector);
  }
  const canvas = element('#arena');
  const ctx = new Proxy({
    createLinearGradient() {
      const stops = [];
      gradients.push(stops);
      return { addColorStop(offset, color) { stops.push({ offset, color }); } };
    },
    fill() { paints.push(this.fillStyle); }
  }, { get(target, key) { return key in target ? target[key] : () => {}; } });
  canvas.getContext = () => ctx;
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
  let releaseBtcCandles, onExchangeLiquidation;
  const btcCandles = new Promise((resolve) => { releaseBtcCandles = resolve; });
  let recent = [];
  const response = (data) => ({ ok: true, json: async () => data });
  const context = vm.createContext({
    document: {
      createElement: () => ({ children: [], append(...children) { this.children.push(...children); }, setAttribute() {}, className: "", textContent: "", querySelector(selector) { return selector === '.tag' ? this.children.find(child => child.className === 'tag') : null; } }),
      querySelector: element, querySelectorAll: (selector) => groups[selector] || [],
      addEventListener(name, handler) { documentHandlers[name] = handler; }
    },
    fetch: async (url, options) => {
      const request = JSON.parse(options.body);
      if (request.type === 'recentTrades') return response(recent);
      if (request.type === 'userFillsByTime') return response([{ coin: 'BTC', tid: 5, px: '100', sz: '600', side: 'A', dir: 'Close Long', liquidation: { liquidatedUser: request.user }, time: 123456 }]);
      if (request.type === 'clearinghouseState') return response({ assetPositions: [{ position: { coin: 'BTC', szi: '-2', liquidationPx: '101', leverage: { type: 'cross', value: 40 } } }] });
      if (request.type === 'candleSnapshot' && request.req.coin === 'BTC') return btcCandles;
      if (request.type === 'candleSnapshot') return response([{ t: Math.floor(Date.now() / 86400000) * 86400000, o: '200', h: '210', l: '190' }]);
      return response([{ universe: [{ name: 'BTC' }, { name: 'ETH' }] }, [{ markPx: '100', openInterest: '5' }, { markPx: '200', openInterest: '6' }]]);
    },
    createExchangeLiquidationFeeds: ({ onEvent }) => {
      onExchangeLiquidation = onEvent;
      return { start() {}, setAsset() {}, stop() {} };
    },
    WebSocket: Socket, AbortSignal, console, devicePixelRatio: 1,
    ResizeObserver: class { observe() {} },
    requestAnimationFrame() {}, setTimeout() {},
    setInterval(callback) { intervals.push(callback); return intervals.length; }, clearInterval() {}
  });
  vm.runInContext(fs.readFileSync(require.resolve('./risk.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./events.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('../key-levels.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./game.js'), 'utf8'), context);
  for (const bias of ['bull', 'bear']) {
    paints.length = 0; gradients.length = 0;
    vm.runInContext(`state.bias = '${bias}'; state.run = 'playing'; drawCharacter(0, 0)`, context);
    const color = gradients[0][1].color;
    const red = parseInt(color.slice(1, 3), 16), green = parseInt(color.slice(3, 5), 16);
    assert.equal(bias === 'bull' ? green > red : red > green, true, `${bias} has the requested color`);
    const blueFill = color => typeof color === 'string' && /^#[\da-f]{6}$/i.test(color)
      && parseInt(color.slice(5, 7), 16) > parseInt(color.slice(1, 3), 16) + 60;
    assert.equal(paints.some(blueFill), false, `${bias} does not cry while playing`);
    paints.length = 0;
    vm.runInContext("state.run = 'over'; drawCharacter(0, 0)", context);
    assert.equal(paints.some(blueFill), true, `${bias} cries after losing`);
  }
  vm.runInContext("state.bias = ''; state.run = 'ready'", context);
  assert.equal(vm.runInContext('compactPrice(50889.251716)', context), '$50.89K');
  assert.equal(vm.runInContext('compactPrice(3500)', context), '$3,500');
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
  vm.runInContext('state.levels = { mh: 101 }', context);
  await vm.runInContext('riskScanner.tick()', context);
  assert.equal(vm.runInContext('state.items.filter(item => item.risk).length', context), 1);
  assert.match(element('#risk-status').textContent, /Sampled SHORT/);
  assert.match(element('#liquidation-feed').children[0].children[0].textContent, /Imminent Short Liquidation: \$0\.20K at \$101 \(near current Monday High @ \$101\.00\)/);
  vm.runInContext('state.items = []', context);
  sockets[0].onmessage({ data: JSON.stringify({ channel: 'trades', data: [trade(3)] }) });
  assert.equal(vm.runInContext('state.items.length', context), 0);
  recent = [trade(3), trade(4)];
  vm.runInContext('state.lastWsTradeAt = 0', context);
  await vm.runInContext('pollRecentTrades()', context);
  assert.equal(element('#prints').textContent, '3');
  const liquidated = `0x${'b'.repeat(40)}`;
  sockets[0].onmessage({ data: JSON.stringify({ channel: 'trades', data: [{ coin: 'BTC', side: 'A', px: '100', sz: '600', tid: 5, time: Date.now(), users: [`0x${'a'.repeat(40)}`, liquidated] }] }) });
  await vm.runInContext('classifier.tick()', context);
  const row = element('#liquidation-feed').children[0];
  assert.match(row.children[0].textContent, /#BTC Liquidated Long: \$60\.00K at \$100$/);
  assert.equal(row.children[1].href, `https://hyperdash.info/trader/${liquidated}`);
  assert.equal(row.children[2].href, 'https://app.hyperliquid.xyz/trade/BTC');
  assert.equal(row.children[3].dateTime, new Date(123456).toISOString());
  const wallet = `0x${'a'.repeat(40)}`;
  const positionRow = await vm.runInContext(`(async()=>{const event={kind:'OPEN',label:'OPEN LONG',notional:31799.81,price:50110,user:'${wallet}',coin:'BTC',time:Date.now()};const row=addFeed(event);await addCurrentLeverage(row,event);return row})()`, context);
  assert.equal(positionRow.children[0].textContent, 'OPEN LONG 40x (current)');
  assert.equal(positionRow.children[1].textContent, '$31,799.81');
  assert.equal(positionRow.children[2].textContent, '@ $50,110');
  vm.runInContext(`addLiquidation({ side: 'SHORT', coin: 'BTC', notional: 49999, price: 100, user: '${liquidated}', time: 123456 })`, context);
  assert.equal(element('#liquidation-feed').children.length, 2, 'fills below $50K are not shown');
  vm.runInContext(`addLiquidation({ side: 'SHORT', coin: 'BTC', notional: 50000, price: 100, user: '${liquidated}', time: 123456 })`, context);
  assert.match(element('#liquidation-feed').children[0].children[0].textContent, /🟢 #BTC Liquidated Short: \$50\.00K/);
  vm.runInContext(`state.levels = { mh: 50000, wo: 50500 }; addLiquidation({ side: 'SHORT', coin: 'BTC', notional: 60000, price: 49923, user: '${liquidated}', time: 123456 })`, context);
  assert.doesNotMatch(element('#liquidation-feed').children[0].textContent, /Key Level/, 'outside the 0.15% key-level tolerance');
  vm.runInContext(`state.levels = { mh: 50000, wo: 50500 }; addLiquidation({ side: 'SHORT', coin: 'BTC', notional: 60000, price: 49950, user: '${liquidated}', time: 123456 })`, context);
  assert.match(element('#liquidation-feed').children[0].children[1].textContent, /📌 Key Level: Monday High at \$50,000/);
  vm.runInContext(`state.levels = { mh: 51000 }; addLiquidation({ side: 'SHORT', coin: 'BTC', notional: 60000, price: 49923, user: '${liquidated}', time: 123456 })`, context);
  assert.doesNotMatch(element('#liquidation-feed').children[0].textContent, /Key Level|near current/);
  vm.runInContext(`state.levels = { dl: 47157, wkl: 47157, mh: 60000 }; addLiquidation({ side: 'LONG', coin: 'BTC', notional: 64690, price: 47176.4, user: '${liquidated}', time: 123456 })`, context);
  const keyed = element('#liquidation-feed').children[0];
  assert.equal(keyed.children[0].textContent, '🔴 #BTC Liquidated Long: $64.69K at $47,176');
  assert.equal(keyed.children[1].textContent, '📌 Key Levels: Daily/Weekly Low at $47,157');
  vm.runInContext(`state.levels = { dl: 47157 }; addLiquidation({ side: 'LONG', coin: 'BTC', notional: 64690, price: 47176.4, user: '${liquidated}', time: 123456 })`, context);
  assert.equal(element('#liquidation-feed').children[0].children[1].textContent, '📌 Key Level: Daily Low at $47,157');
  vm.runInContext(`state.levels = { dl: 46000 }; addLiquidation({ side: 'LONG', coin: 'BTC', notional: 64690, price: 47176.4, user: '${liquidated}', time: 123456 })`, context);
  assert.doesNotMatch(element('#liquidation-feed').children[0].textContent, /Key Level/);
  assert.equal(vm.runInContext("state.levels = { mh: 100 }; nearbyLevel(100.5)?.name", context), 'Monday High');
  assert.equal(vm.runInContext('nearbyLevel(100.5001)', context), undefined);
  const count = element('#liquidation-feed').children.length;
  vm.runInContext(`state.levels = { mh: 100 }; addLiquidation({ kind: 'RISK', side: 'SHORT', coin: 'BTC', notional: 15000, price: 100.6, distance: 0.2, user: '${liquidated}', time: 123456, snapshotTime: 121456 }); addLiquidation({ kind: 'RISK', side: 'SHORT', coin: 'BTC', notional: 200000, price: 100.6, distance: 0.2, user: '${liquidated}', time: 123456, snapshotTime: 121456 })`, context);
  assert.equal(element('#liquidation-feed').children.length, count, 'all imminent alerts outside the key-level threshold are hidden');
  vm.runInContext(`state.levels = { mh: 48732 }; addLiquidation({ kind: 'RISK', side: 'SHORT', coin: 'BTC', notional: 15067.45, price: 48770.32, distance: 0.2, user: '${liquidated}', time: 123456, snapshotTime: 121456 })`, context);
  const imminent = element('#liquidation-feed').children[0];
  assert.equal(imminent.children[0].textContent, '⚠️ 🟢 #BTC Imminent Short Liquidation: $15.07K at $48,770 (near current Monday High @ $48,732)');
  assert.equal(imminent.children[1].textContent, '[HyperLiquid]');
  assert.equal(imminent.children[1].href, 'https://app.hyperliquid.xyz/join/CR2140');
  assert.equal(imminent.children.length, 2);
  vm.runInContext('draw = () => {}; state.width = 800; state.height = 470; resetRun(); flap(); state.lastFrame = 1000; animate(1050)', context);
  assert.ok(vm.runInContext('state.playerY', context) < .5, 'flapping rises against gravity');
  assert.equal(vm.runInContext('state.fx.length', context), 0, 'keyboard flaps do not spray sparks at the character');
  vm.runInContext('flap({ x: 100, y: 120 })', context);
  assert.ok(vm.runInContext('state.fx.length', context) > 10, 'a touch emits sparks at the touch point');
  assert.ok(vm.runInContext('state.fx.every(f => f.x === 100 && f.y === 120)', context));
  assert.ok(vm.runInContext('new Set(state.fx.map(f => Math.round(f.hue))).size > 8', context), 'sparks span a gradient of hues');
  vm.runInContext('state.fx.forEach(f => f.born -= 5000); drawFx()', context);
  assert.equal(vm.runInContext('state.fx.length', context), 0, 'effects expire');
  vm.runInContext('state.velocity = 0; const yBeforeFall = state.playerY; animate(1100)', context);
  assert.ok(vm.runInContext('state.playerY > yBeforeFall', context), 'gravity pulls the character down');
  vm.runInContext(`const originalRandom = Math.random; const randomValues = [0.1, 0, 0.9, 0.999]; Math.random = () => randomValues.shift();
    spawn({price: 100, kind: 'OPEN'}); spawn({price: 100, kind: 'OPEN'}); Math.random = originalRandom`, context);
  assert.deepEqual(Array.from(vm.runInContext('state.items.map(i => [i.x, i.direction, i.height, i.y])', context), row => Array.from(row)),
    [[-25, 1, 0.12, 96], [825, -1, 0.88, 400]], 'events start on either side at independent random heights');
  vm.runInContext('state.height = 270; placePellets()', context);
  assert.deepEqual(Array.from(vm.runInContext('state.items.map(i => Math.round(i.y))', context)), [72, 224], 'random heights scale with the arena');
  vm.runInContext(`state.items = []; state.height = 470; placePellets(); Math.random = () => 0;
    for (let i=0; i<10; i++) spawn({price:100, points:i});
    Math.random = originalRandom`, context);
  assert.equal(vm.runInContext('state.items.length', context), 5);
  assert.deepEqual(Array.from(vm.runInContext('state.items.map(i => i.points).sort((a,b)=>a-b)', context)), [5, 6, 7, 8, 9], 'crowded lanes retain higher-priority events');
  assert.ok(vm.runInContext('state.items.every((a,i) => state.items.every((b,j) => i===j || Math.abs(a.y-b.y)>=48))', context), 'bursts have separated lanes');
  vm.runInContext('state.height = 190; placePellets()', context);
  assert.ok(vm.runInContext('state.items.every((a,i) => state.items.every((b,j) => i===j || Math.abs(a.y-b.y)>=48))', context), 'lanes remain separated after resizing');
  vm.runInContext('state.height = 470; state.velocity = 0; state.items = [{ x: 421, height: .1, direction: 1 }, { x: 379, height: .9, direction: -1 }]; animate(1150)', context);
  assert.equal(element('#score').textContent, '0002', 'events dodged from both directions earn points');
  vm.runInContext('animate(1200)', context);
  assert.equal(element('#score').textContent, '0002', 'each event only scores once');
  vm.runInContext('state.items = [{ x: 370, height: state.playerY, direction: 1 }]; animate(1250)', context);
  assert.equal(vm.runInContext('state.run', context), 'over', 'hitting an event from the left ends the run');
  assert.match(element('#round-label').textContent, /GAME OVER/);
  vm.runInContext('flap()', context);
  assert.equal(vm.runInContext('state.run', context), 'playing');
  assert.equal(element('#score').textContent, '0000', 'restarting clears the score');
  assert.equal(vm.runInContext('state.items.length', context), 0);
  vm.runInContext('state.items = [{ x: 430, height: state.playerY, direction: -1 }]; state.velocity = 0; state.lastFrame = 1250; animate(1300)', context);
  assert.equal(vm.runInContext('state.run', context), 'over', 'hitting an event from the right ends the run');
  vm.runInContext('flap()', context);
  vm.runInContext('state.playerY = .999; state.velocity = 200; state.lastFrame = 1300; animate(1350)', context);
  assert.equal(vm.runInContext('state.run', context), 'over', 'hitting the floor ends the run');
  vm.runInContext('state.width = state.height = 0', context);

  eth.handlers.click();
  await new Promise(setImmediate);
  assert.equal(element('#market-price').textContent, '$200.00');
  assert.equal(element('#prints').textContent, '0');
  releaseBtcCandles(response([{ t: Date.now(), o: '100', h: '999', l: '90' }]));
  await new Promise(setImmediate);
  assert.equal(element('#daily-high').textContent, '$210.00');
  vm.runInContext("state.items = [{ x: 24.4, y: 48.5, user: '0x" + 'a'.repeat(40) + "', label: 'X' }]; inspect(state.items[0])", context);
  assert.equal(vm.runInContext('state.paused', context), true);
  const before = element('#score').textContent;
  const itemX = vm.runInContext('state.items[0].x', context);
  vm.runInContext('animate(2000)', context);
  assert.equal(element('#score').textContent, before);
  assert.equal(vm.runInContext('state.items[0].x', context), itemX, 'obstacles pause during wallet inspection');
  vm.runInContext('setPaused(false)', context);
  assert.equal(vm.runInContext('state.paused', context), false);
  vm.runInContext('resetRun()', context);
  let prevented = false;
  documentHandlers.keydown({ key: ' ', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(vm.runInContext('state.run', context), 'playing', 'space starts the game');
  vm.runInContext('resetRun()', context);
  documentHandlers.keydown({ key: ' ', target: { dataset: { bias: 'bull' }, matches(selector) { return selector === 'button'; } }, preventDefault() {} });
  assert.equal(vm.runInContext('state.run', context), 'playing', 'space flaps while the chosen character button is focused');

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
  vm.runInContext(`clock = Date.parse('2026-12-09T12:00:00Z'); state.liveExtremes.clear(); buildLevels([
    {t: Date.parse('2026-12-07T00:00:00Z'), o: 46400, h: 48750, l: 46000},
    {t: Date.parse('2026-12-08T00:00:00Z'), o: 47600, h: 48150, l: 47000},
    {t: Date.parse('2026-12-09T00:00:00Z'), o: 47300, h: 47900, l: 46800}
  ])`, context);
  assert.equal(element('#monday-high').textContent, '$48,750');
  assert.equal(element('#previous-high').textContent, '$48,150');
  assert.equal(element('#daily-open').textContent, '$47,300');
  assert.equal(element('#daily-low').textContent, '$46,800');
  assert.equal(element('#weekly-open').textContent, '$46,400');
  vm.runInContext(`clock = Date.parse('2026-12-14T00:00:00Z'); rollLevelDay()`, context);
  assert.equal(element('#monday-high').textContent, '—');
  assert.equal(element('#weekly-open').textContent, '—');
  onExchangeLiquidation({ exchange: 'Bitget', coin: 'BTC', side: 'SHORT', price: 50000, quantity: 0.0005, notional: 25, time: Date.now() });
  const exchangeRow = element('#liquidation-feed').children[0];
  assert.equal(exchangeRow.children[0].textContent, '🟢 Bitget #BTC Liquidated Short: $25.00 at $50,000');
  assert.equal(exchangeRow.children.length, 2, 'public exchange liquidation events have no wallet links');
  assert.equal(vm.runInContext('state.items.at(-1).label', context), 'Bitget SHORT', 'exchange liquidations also become obstacles');
});
