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
          fillRect() {}, beginPath() {}, arc() {}, fill() { dots.push(this.fillStyle); },
          fillText(text) { drawn.push(text); ink.push({ text, color: this.fillStyle }); },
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
      { coin: 'BTC', side: 'SHORT', price: 100, notional: 30000, time: 150000, exchange: 'Bybit', imminent: true },
      { coin: 'ETH', side: 'SHORT', price: 10, notional: 20000, time: 150000, exchange: 'Bitget' },
      { coin: 'BTC', side: 'SHORT', price: 100, notional: 20000, time: 90000, exchange: 'Bybit' }
    ] },
    liqIsTop: () => true, liqAmount: value => `$${value}`, liqPrice: value => `$${value}`,
    LIQ_VOL_WINDOW_MS: 300000, liqLog: [], liqVolatility: () => ({ level: 'HIGH', side: 'LONG' }),
    liqVolatilityText: () => 'HIGH VOLATILITY'
  });
  element('#connection-state').textContent = 'STALE RANKINGS';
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

test('liquidation video uses confirmed recent events from all exchanges in the current session', () => {
  const { context } = shareContext();
  const snapshot = context.shareSnapshot('liquidations', 200000);
  assert.equal(snapshot.rows.length, 3, 'imminent estimates are excluded but all exchanges remain');
  assert.equal(snapshot.recent.length, 2, 'events from before the session are excluded from video');
  assert.equal(snapshot.recent[0].side, 'LONG');
  assert.equal(snapshot.high, true);
  return assert.rejects(context.recordShareVideo(snapshot), /not supported/);
});

test('liquidation graphics match the feed colors for long and short events', () => {
  const { context, ink, dots } = shareContext();
  const snapshot = context.shareSnapshot('liquidations', 200000);
  context.drawShareGraphic(context.document.createElement('canvas'), snapshot);
  assert.deepEqual(dots, ['#ff8a7a', '#c7f276', '#c7f276']);
  assert.ok(ink.some(entry => entry.text === '$100' && entry.color === '#ff8a7a'));
  assert.ok(ink.some(entry => entry.text === '$10' && entry.color === '#c7f276'));
  assert.ok(ink.some(entry => entry.text.includes('Liquidated Long') && entry.color === '#dce7dc'));
  assert.ok(ink.some(entry => entry.text === 'Bybit' && entry.color === '#c7f276'));
  assert.ok(ink.some(entry => entry.text === 'HIGH VOLATILITY' && entry.color === '#ff8a7a'));
});

test('high-volatility video records watermarked frames and stops its stream', async () => {
  const { context, drawn, dots } = shareContext();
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
  const snapshot = context.shareSnapshot('liquidations', now);
  const recording = context.recordShareVideo(snapshot);
  now += 5000;
  interval();
  const blob = await recording;
  assert.equal(blob.type, 'video/webm;codecs=vp9');
  assert.ok(blob.size > 0);
  assert.equal(stopped, true);
  assert.ok(drawn.filter(text => text === 'PerProp.trade').length >= 2, 'watermark appears in recorded frames');
  assert.deepEqual(dots, ['#ff8a7a', '#c7f276'], 'video frames use the same event colors');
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
  now += 5000;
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

test('video creation is disabled without high volatility', async () => {
  const { context, element } = shareContext();
  context.liqVolatility = () => ({ level: 'LOW' });
  await context.openShare('liquidations');
  assert.equal(element('#share-video').hidden, false);
  assert.equal(element('#share-video').disabled, true);
  assert.match(element('#share-status').textContent, /during high volatility/);
});
