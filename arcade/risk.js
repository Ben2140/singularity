'use strict';

function createRiskScanner({ fetchState, onAlert, onStatus, shouldAlert = () => true, now = Date.now }) {
  const queue = [];
  const queued = new Set();
  const recentlyChecked = new Map();
  const positions = new Map();
  const alerted = new Map();
  let generation = 0, asset = 'BTC', busy = false, lastRequest = 0, nextRequest = 0, mark = 0, markTime = 0;
  let lastAlert = null, lastFailure = '', inFlightAddress = '';

  function reset(nextAsset) {
    generation++;
    asset = nextAsset;
    queue.length = 0;
    queued.clear();
    recentlyChecked.clear();
    positions.clear();
    alerted.clear();
    mark = 0;
    markTime = 0;
    lastAlert = null;
    lastFailure = '';
    onStatus('Waiting for sampled trade accounts and a mark price.');
  }

  function addUsers(users, notional = 0) {
    if (!Array.isArray(users)) return;
    for (const user of users) {
      if (typeof user !== 'string' || !/^0x[0-9a-f]{40}$/i.test(user)) continue;
      const address = user.toLowerCase();
      if (queued.has(address)) {
        const existing = queue.find(item => item.address === address);
        if (existing && Number.isFinite(notional) && notional > existing.notional) {
          existing.notional = notional;
          queue.sort((a, b) => b.notional - a.notional);
        }
        continue;
      }
      if (address === inFlightAddress || (recentlyChecked.has(address) && now() - recentlyChecked.get(address) < 60000)) continue;
      queue.push({ address, notional: Number.isFinite(notional) ? notional : 0 });
      queued.add(address);
      queue.sort((a, b) => b.notional - a.notional);
      if (queue.length > 100) queued.delete(queue.pop().address);
    }
  }

  function setMark(value) {
    if (Number.isFinite(value) && value > 0) {
      mark = value;
      markTime = now();
      for (const [address, position] of positions) {
        if (now() - position.time >= 30000) positions.delete(address);
        else checkPosition(address, position);
      }
    }
  }

  function checkPosition(address, position) {
    const distance = position.side === 'LONG'
      ? (mark - position.liquidationPrice) / mark * 100
      : (position.liquidationPrice - mark) / mark * 100;
    if (distance < 0 || distance > 2 || !shouldAlert(position.liquidationPrice) || (alerted.has(address) && now() - alerted.get(address) < 60000)) return;
    alerted.set(address, now());
    if (alerted.size > 200) alerted.delete(alerted.keys().next().value);
    lastAlert = { user: address, side: position.side, liquidationPrice: position.liquidationPrice, distance, notional: position.size * mark, time: now(), snapshotTime: position.time };
    onAlert(lastAlert);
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
    if (lastAlert && shouldAlert(lastAlert.liquidationPrice) && now() - lastAlert.snapshotTime < 30000 && now() - markTime < 30000) {
      const distance = lastAlert.side === 'LONG'
        ? (mark - lastAlert.liquidationPrice) / mark * 100
        : (lastAlert.liquidationPrice - mark) / mark * 100;
      if (distance >= 0 && distance <= 2) {
        onStatus(`Sampled ${lastAlert.side} · $${lastAlert.notional.toLocaleString('en-US', { maximumFractionDigits: 0 })} · ${distance.toFixed(2)}% from estimated liquidation at $${lastAlert.liquidationPrice.toLocaleString('en-US', { maximumFractionDigits: 6 })} · snapshot ${Math.floor((now() - lastAlert.snapshotTime) / 1000)}s old`);
        return;
      }
    }
    onStatus(lastFailure || (queue.length ? 'Scanning sampled accounts; no current near-liquidation alert.' : 'Waiting for sampled trade accounts.'));
  }

  async function tick() {
    updateStatus();
    if (busy || !queue.length || !mark || now() - markTime >= 30000 || now() - lastRequest < 1000 || now() < nextRequest) return;
    const { address } = queue.shift();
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
      if (!Number.isFinite(size) || size === 0 || !Number.isFinite(liquidationPrice) || liquidationPrice <= 0 || now() - markTime >= 30000) {
        positions.delete(address);
        return;
      }
      const side = size > 0 ? 'LONG' : 'SHORT';
      const observed = { side, liquidationPrice, size: Math.abs(size), time: now() };
      positions.delete(address);
      positions.set(address, observed);
      if (positions.size > 200) positions.delete(positions.keys().next().value);
      checkPosition(address, observed);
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
