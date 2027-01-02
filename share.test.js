'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function shareContext() {
  const elements = new Map(), drawn = [], ink = [], dots = [], revoked = [];
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      textContent: '', hidden: false, disabled: false, handlers: {},
      addEventListener(name, callback) { this.handlers[name] = callback; },
      showModal() { this.open = true; }, close() { this.open = false; this.handlers.close(); },
      removeAttribute(name) { delete this[name]; }
    });
    return elements.get(selector);
  };
  class LocalURL extends URL {}
  LocalURL.createObjectURL = () => 'blob:share-preview';
  LocalURL.revokeObjectURL = url => revoked.push(url);
  const context = vm.createContext({
    document: {
      querySelector: element,
      createElement(tag) {
        if (tag === 'a') return { click() {} };
        assert.equal(tag, 'canvas');
        const canvasContext = {
          setTransform() {}, beginPath() {}, arc() {}, fill() {},
          fillRect() { dots.push(this.fillStyle); },
          fillText(text, x, y) { drawn.push(text); ink.push({ text, color: this.fillStyle, x, y }); },
          measureText: text => ({ width: text.length * 10 })
        };
        return { width: 0, height: 0,
          getContext: () => canvasContext,
          toBlob: callback => callback(new Blob(['image'], { type: 'image/png' })) };
      }
    },
    URL: LocalURL, URLSearchParams, Blob, console, navigator: {}, setTimeout() {}, clearInterval() {},
    whaleSession: () => ({ name: 'Europe', start: 100000 }),
    currentMarketTopAssets: ['BTC', 'ETH'],
    latestItems: new Map([['BTC', { coin: 'BTC', record: { price: 100, change: 2 } }], ['ETH', { coin: 'ETH', record: { price: 10, change: -1 } }]]),
    price: value => `$${value}`, percent: value => ({ text: `${value > 0 ? '+' : ''}${value}%` }),
    liqState: { rows: [
      { coin: 'BTC', side: 'LONG', price: 100, notional: 20000, time: 160000, exchange: 'Bybit' },
      { coin: 'BTC', side: 'SHORT', liquidationPrice: 99, distance: 0.25, notional: 30000, time: 150000, exchange: 'Bybit', imminent: true },
      { coin: 'ETH', side: 'SHORT', price: 10, notional: 20000, time: 150000, exchange: 'Bitget' },
      { coin: 'BTC', side: 'SHORT', price: 100, notional: 20000, time: 90000, exchange: 'Bybit' }
    ] },
    liqIsTop: () => true,
    liqRowParts: row => {
      const direction = row.keyLevel?.includes('High') ? 'High' : row.keyLevel?.includes('Low') ? 'Low' : null;
      return { side: row.side, imminent: !!row.imminent,
        prefix: `#${row.coin} ${row.imminent ? 'Imminent' : 'Liquidated'} ${row.side === 'LONG' ? 'Long' : 'Short'}: $${row.notional} ${row.imminent ? `@ ${row.distance}% away (liq: ` : 'at '}`,
        price: `$${row.imminent ? row.liquidationPrice : row.price}`, joiner: row.imminent ? ') ' : ' on ',
        exchange: row.exchange === 'Bybit' ? 'ByBit' : 'BitGet', direction, pin: direction === 'High' ? '▲' : direction === 'Low' ? '▼' : row.keyLevel ? '📌' : '',
        level: row.keyLevel ? `${row.keyLevel}${row.rsi ? ' (Extreme Overbought)' : ''}` : '', time: 'time' };
    },
    LIQ_LIMIT: 20,
    liqLog: [], liqVolatility: () => ({ level: 'HIGH', side: 'LONG' }),
    liqVolatilityText: () => 'HIGH VOLATILITY'
  });
  element('#connection-state').textContent = 'STALE RANKINGS';
  element('#flow-state').textContent = '3/3 LIVE';
  vm.runInContext(fs.readFileSync(require.resolve('./share.js'), 'utf8'), context);
  return { context, elements, element, drawn, ink, dots, revoked };
}

test('market sharing uses requested text and keeps the watermark', async () => {
  const { context, element, drawn, revoked } = shareContext();
  await context.openShare('markets');
  assert.equal(element('#share-dialog').open, true);
  assert.ok(!drawn.includes('PERPROP.TRADE'));
  assert.ok(drawn.includes('PerProp.trade'));
  assert.ok(drawn.includes('Top Tickers from cryptoS to Stocks'));
  assert.ok(!drawn.some(text => /STALE RANKINGS|PARTIAL DATA|Sampled markets/.test(text)));
  assert.ok(drawn.some(text => text.includes('$BTC')));
  assert.ok(drawn.some(text => text.includes('$ETH')));
  assert.equal(new URL(element('#share-x-text').href).searchParams.get('text'), 'Top Tickers with Europe Session: $BTC $ETH');
  assert.equal(new URL(element('#share-telegram-text').href).searchParams.get('text'), 'Top Tickers with Europe Session: $BTC $ETH');
  assert.equal(element('#share-download').disabled, false);
  await element('#share-file').handlers.click();
  assert.match(element('#share-status').textContent, /not supported/);
  element('#share-dialog').close();
  assert.deepEqual(revoked, ['blob:share-preview']);
});

test('native shares include image and caption for each platform', async () => {
  const { context, element } = shareContext();
  const sent = [];
  context.File = class extends Blob { constructor(parts, name, options) { super(parts, options); this.name = name; } };
  context.navigator.canShare = ({ files }) => files.length === 1;
  context.navigator.share = async data => sent.push(data);
  await context.openShare('liquidations');
  await element('#share-x').handlers.click();
  await element('#share-telegram').handlers.click();
  assert.equal(sent.length, 2);
  for (const data of sent) {
    assert.equal(data.files[0].name, 'perprop-liquidations.png');
    assert.equal(data.text, 'Liquidations from Top Tickers: $BTC $ETH\nhttps://perprop.trade/');
  }
});

test('liquidation video holds the latest 20 confirmed events, even without high volatility', async () => {
  const { context, element } = shareContext();
  context.liqState.rows = Array.from({ length: 30 }, (_, i) => ({
    coin: `T${i}`, side: 'LONG', price: 10, notional: 20000, exchange: 'Bybit', time: 199000 - i,
    ...(i === 0 ? { imminent: true, liquidationPrice: 9, distance: 0.2 } : {})
  }));
  context.liqVolatility = () => ({ level: 'LOW' });
  const snapshot = context.shareSnapshot('liquidations', 200000);
  assert.equal(snapshot.rows.length, 10, 'image shows ten events');
  assert.equal(snapshot.events.length, 20);
  assert.equal(snapshot.events[0].coin, 'T1', 'imminent estimates are not liquidation events');
  await context.openShare('liquidations');
  assert.equal(element('#share-video').disabled, false);
  return assert.rejects(context.recordShareVideo(snapshot), /not supported/);
});

test('liquidation graphics copy the feed panel colors and text', () => {
  const { context, ink, dots } = shareContext();
  const snapshot = context.shareSnapshot('liquidations', 200000);
  context.drawShareGraphic(context.document.createElement('canvas'), snapshot);
  assert.ok(ink.some(entry => entry.text === '$100' && entry.color === '#ff8a7a'));
  assert.ok(ink.some(entry => entry.text === '$10' && entry.color === '#c7f276'));
  assert.ok(ink.some(entry => entry.text === 'Liquidated ' && entry.color === '#dce7dc'));
  assert.ok(ink.some(entry => entry.text === 'ByBit' && entry.color === '#c7f276'));
  for (const text of ['Liquidations', '3/3 LIVE', 'EUROPE SESSION']) assert.ok(ink.some(entry => entry.text === text), text);
  assert.ok(ink.some(entry => entry.text === 'HIGH VOLATILITY ON $BTC $ETH'));
  assert.ok(dots.includes('#ff8a7a') && dots.includes('#c7f276'), 'rows have side-coloured borders');
});

test('liquidation image shows ten events without clipping', () => {
  const { context, ink, drawn } = shareContext();
  context.liqState.rows = Array.from({ length: 21 }, (_, i) => ({
    coin: `TICKER${i}`, side: i % 2 ? 'SHORT' : 'LONG', price: 10, notional: 20000,
    exchange: 'Bybit', time: 199000 - i, ...(i === 0 ? { imminent: true, liquidationPrice: 9.75, distance: 0.25 } : {}),
    ...(i === 1 ? { keyLevel: 'Key Levels: New Daily/Weekly High at $10', rsi: 91 } : {})
  }));
  const canvas = context.document.createElement('canvas');
  context.drawShareGraphic(canvas, context.shareSnapshot('liquidations', 200000));
  assert.ok(drawn.includes('PerProp.trade'));
  assert.ok(drawn.includes('#TICKER9 '));
  assert.ok(!drawn.includes('#TICKER10 '));
  assert.ok(drawn.includes('$9.75'));
  assert.ok(ink.some(entry => entry.text === '▲' && entry.color === '#c7f276'));
  assert.ok(ink.every(entry => entry.y < canvas.height / 2), 'all text stays inside the image');
});

test('high volatility is kept for tickers whose liquidation burst has since cooled', () => {
  const { context, drawn } = shareContext();
  context.liqVolatility = (rows, now) => ({ level: rows.filter(row => now - row.time <= 1000).length >= 3 ? 'HIGH' : 'LOW', side: 'LONG' });
  const event = (coin, time) => ({ coin, side: 'LONG', price: 10, notional: 20000, exchange: 'Bybit', time });
  context.liqState.rows = [event('ETH', 199000), event('BTC', 100002), event('BTC', 100001), event('BTC', 100000)];
  context.drawShareGraphic(context.document.createElement('canvas'), context.shareSnapshot('liquidations', 200000));
  assert.ok(drawn.includes('HIGH VOLATILITY ON $BTC'));
});

test('video records every event in watermarked frames and stops its stream', async () => {
  const { context, drawn } = shareContext();
  const createElement = context.document.createElement;
  let interval, stopped = false, now = 200000;
  context.Date = class extends Date { static now() { return now; } };
  context.setInterval = fn => { interval = fn; return 1; };
  context.document.createElement = tag => {
    const node = createElement(tag);
    if (tag === 'canvas') node.captureStream = () => ({ getTracks: () => [{ stop() { stopped = true; } }] });
    return node;
  };
  context.MediaRecorder = class {
    static isTypeSupported() { return true; }
    constructor(stream, options) { this.mimeType = options.mimeType; }
    start() {}
    stop() { this.ondataavailable({ data: new Blob(['video']) }); this.onstop(); }
  };
  context.liqState.rows = Array.from({ length: 20 }, (_, i) => ({ coin: `V${i}`, side: 'LONG', price: 10, notional: 20000, exchange: 'Bybit', time: 199000 - i }));
  const recording = context.recordShareVideo(context.shareSnapshot('liquidations', now));
  for (const end = now + 14500; now < end;) { now += 600; interval(); }
  const blob = await recording;
  assert.equal(blob.type, 'video/webm;codecs=vp9');
  assert.equal(stopped, true);
  for (let i = 0; i < 20; i++) assert.ok(drawn.includes(`#V${i} `), `V${i} appears`);
  assert.ok(drawn.filter(text => text === 'PerProp.trade').length >= 20);
});

test('prepared video persists behind the video icon and shares matching caption', async () => {
  const { context, element } = shareContext();
  let interval, now = 200000, sent;
  context.Date = class extends Date { static now() { return now; } };
  context.setInterval = fn => { interval = fn; return 1; };
  const createElement = context.document.createElement;
  context.document.createElement = tag => {
    const node = createElement(tag);
    if (tag === 'canvas') node.captureStream = () => ({ getTracks: () => [{ stop() {} }] });
    return node;
  };
  context.MediaRecorder = class {
    static isTypeSupported() { return true; }
    constructor(stream, options) { this.mimeType = options.mimeType; }
    start() {}
    stop() { this.ondataavailable({ data: new Blob(['video']) }); this.onstop(); }
  };
  context.File = class extends Blob { constructor(parts, name, options) { super(parts, options); this.name = name; } };
  context.navigator.canShare = () => true;
  context.navigator.share = async data => { sent = data; };
  await context.openShare('liquidations');
  const creation = element('#share-video').onclick();
  now += 20000;
  interval();
  await creation;
  assert.equal(element('#share-video-ready').hidden, false);
  element('#share-dialog').close();
  await element('#share-video-ready').handlers.click();
  await new Promise(setImmediate);
  await element('#share-file').handlers.click();
  assert.equal(sent.files[0].name, 'perprop-liquidations.webm');
  assert.equal(sent.text, 'Liquidations from Top Tickers: $BTC $ETH\nhttps://perprop.trade/');
});

test('video creation is disabled without confirmed events', async () => {
  const { context, element } = shareContext();
  context.liqState.rows = context.liqState.rows.map(row => ({ ...row, imminent: true, liquidationPrice: 9, distance: 0.2 }));
  await context.openShare('liquidations');
  assert.equal(element('#share-video').hidden, false);
  assert.equal(element('#share-video').disabled, true);
  assert.match(element('#share-status').textContent, /confirmed liquidation/);
});
