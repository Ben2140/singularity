'use strict';

const fs = require('node:fs');
const vm = require('node:vm');

const cachePath = process.argv[2];
if (!cachePath) throw new Error('Provide a cache file path');

const storage = new Map();
if (fs.existsSync(cachePath)) {
  const rows = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  if (!Array.isArray(rows)) throw new Error('Invalid existing liquidation cache');
  storage.set('wickbreaker-liquidations-v1', JSON.stringify(rows));
}
const element = () => ({
  append() {}, replaceChildren() {}, addEventListener() {}, setAttribute() {},
  classList: { toggle() {} }
});
const elements = new Map();
const context = vm.createContext({
  LIQUIDATION_COLLECTOR: true,
  document: {
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, element());
      return elements.get(selector);
    },
    querySelectorAll: () => [],
    createElement: element
  },
  localStorage: {
    getItem: (key) => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value)
  },
  WebSocket, fetch, AbortSignal, URL, URLSearchParams, Intl, console,
  setInterval, clearInterval, setTimeout, clearTimeout
});
for (const file of ['feed-cache.js', 'arcade/events.js', 'liquidations.js']) {
  vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
}
setTimeout(() => {
  const rows = JSON.parse(storage.get('wickbreaker-liquidations-v1') || '[]');
  fs.writeFileSync(cachePath, `${JSON.stringify(rows)}\n`);
  process.exit(0);
}, 270000);
