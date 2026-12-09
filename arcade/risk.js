'use strict';

function createRiskScanner({ fetchState, onAlert, onStatus, now = Date.now }) {
  const queue = [];
  const queued = new Set();
  const recentlyChecked = new Map();
  let generation = 0, asset = 'BTC', busy = false, lastRequest = 0, nextRequest = 0, mark = 0, markTime = 0;
  let lastAlert = null, lastFailure = '', inFlightAddress = '';

  function reset(nextAsset) {
    generation++;
    asset = nextAsset;
    queue.length = 0;
    queued.clear();
    recentlyChecked.clear();
    mark = 0;
    markTime = 0;
    lastAlert = null;
    lastFailure = '';
    onStatus('Waiting for sampled trade accounts and a mark price.');
  }

  function addUsers(users) {
    if (!Array.isArray(users)) return;
    for (const user of users) {
      if (typeof user !== 'string' || !/^0x[0-9a-f]{40}$/i.test(user)) continue;
      const address = user.toLowerCase();
      if (queue.length >= 12 || queued.has(address) || address === inFlightAddress || (recentlyChecked.has(address) && now() - recentlyChecked.get(address) < 60000)) continue;
      queue.push(address);
      queued.add(address);
    }
  }

  function setMark(value) {
    if (Number.isFinite(value) && value > 0) {
      mark = value;
      markTime = now();
    }
  }

  function updateStatus() {
    if (lastFailure) {
      onStatus(lastFailure);
      return;
    }
    if (!mark || now() - markTime >= 30000) {
      onStatus('Waiting for a fresh Hyperliquid mark price before scanning.');
      return;
    }
    if (lastAlert && now() - lastAlert.time < 30000 && now() - markTime < 30000) {
      const distance = lastAlert.side === 'LONG'
        ? (mark - lastAlert.liquidationPrice) / mark * 100
        : (lastAlert.liquidationPrice - mark) / mark * 100;
      if (distance >= 0 && distance <= 2) {
        onStatus(`Sampled ${lastAlert.side} · $${lastAlert.notional.toLocaleString('en-US', { maximumFractionDigits: 0 })} · ${distance.toFixed(2)}% from estimated liquidation at $${lastAlert.liquidationPrice.toLocaleString('en-US', { maximumFractionDigits: 6 })} · snapshot ${Math.floor((now() - lastAlert.time) / 1000)}s old`);
        return;
      }
    }
    onStatus(lastFailure || (queue.length ? 'Scanning sampled accounts; no current near-liquidation alert.' : 'Waiting for sampled trade accounts.'));
  }

  async function tick() {
    updateStatus();
    if (busy || !queue.length || !mark || now() - markTime >= 30000 || now() - lastRequest < 5000 || now() < nextRequest) return;
    const address = queue.shift();
    queued.delete(address);
    const currentGeneration = generation, currentAsset = asset;
    busy = true;
    inFlightAddress = address;
    lastRequest = now();
    try {
      const snapshot = await fetchState(address);
      if (currentGeneration !== generation) return;
      if (!Array.isArray(snapshot?.assetPositions)) throw new Error('Invalid account snapshot');
      lastFailure = '';
      nextRequest = 0;
      recentlyChecked.set(address, now());
      if (recentlyChecked.size > 200) recentlyChecked.delete(recentlyChecked.keys().next().value);
      const position = snapshot.assetPositions.map((row) => row.position).find((row) => row?.coin === currentAsset);
      const size = Number(position?.szi), liquidationPrice = Number(position?.liquidationPx);
      if (!Number.isFinite(size) || size === 0 || !Number.isFinite(liquidationPrice) || liquidationPrice <= 0 || now() - markTime >= 30000) return;
      const side = size > 0 ? 'LONG' : 'SHORT';
      const distance = side === 'LONG' ? (mark - liquidationPrice) / mark * 100 : (liquidationPrice - mark) / mark * 100;
      if (distance < 0 || distance > 2) return;
      lastAlert = { user: address, side, liquidationPrice, distance, notional: Math.abs(size) * mark, time: now() };
      onAlert(lastAlert);
    } catch (error) {
      if (currentGeneration === generation) {
        lastFailure = `Sample scan unavailable: ${error.message}`;
        nextRequest = now() + 30000;
        console.warn('Sample account scan failed', error);
      }
    } finally {
      busy = false;
      inFlightAddress = '';
      if (currentGeneration === generation) updateStatus();
    }
  }

  return { reset, addUsers, setMark, tick };
}
