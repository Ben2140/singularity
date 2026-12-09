'use strict';

function classifyFill(fill) {
  if (!fill || typeof fill.dir !== 'string') return null;
  const dir = fill.dir, pnl = Number(fill.closedPnl);
  const notional = Number(fill.px) * Number(fill.sz);
  if (!(notional > 0)) return null;
  if (fill.liquidation) {
    const side = /short/i.test(dir) ? 'SHORT' : 'LONG';
    return { kind: 'LIQUIDATION', label: `LIQUIDATED ${side}`, side, notional, points: 10 };
  }
  if (/^open (long|short)$/i.test(dir)) {
    const side = /long/i.test(dir) ? 'LONG' : 'SHORT';
    return { kind: 'OPEN', label: `OPEN ${side}`, side, notional, points: 2 };
  }
  if (/^close (long|short)$/i.test(dir)) {
    const side = /long/i.test(dir) ? 'LONG' : 'SHORT';
    if (pnl > 0) return { kind: 'PROFIT', label: `TAKE PROFIT ${side}`, side, notional, points: 3 };
    if (pnl < 0) return { kind: 'LOSS', label: `CUT LOSS ${side}`, side, notional, points: 3 };
    return { kind: 'CLOSE', label: `CLOSE ${side}`, side, notional, points: 2 };
  }
  return null;
}

function createEventClassifier({ fetchFills, onEvent, onStatus, minNotional = 10000, now = Date.now }) {
  const queue = [];
  let generation = 0, busy = false, nextRequest = 0, checked = 0, matched = 0, failure = '', large = 0, noWallet = 0, notFound = 0, other = 0;

  function reset() {
    generation++;
    queue.length = 0;
    checked = 0;
    matched = 0;
    large = 0; noWallet = 0; notFound = 0; other = 0;
    failure = '';
    onStatus('Watching for large perp executions to classify.');
  }

  function add(trade) {
    if (!trade || !(trade.notional >= minNotional)) return;
    if (trade.liquidation) {
      const side = trade.side === 'B' ? 'SHORT' : 'LONG';
      large++;
      matched++;
      onEvent({
        kind: 'LIQUIDATION', label: `LIQUIDATED ${side}`, side, notional: trade.notional,
        points: 10, price: trade.price, time: trade.time, user: trade.liquidation.liquidatedUser
      });
      return;
    }
    if (!Array.isArray(trade.users)) { noWallet++; return; }
    const user = trade.side === 'B' ? trade.users[0] : trade.users[1];
    if (typeof user !== 'string' || !/^0x[0-9a-f]{40}$/i.test(user)) return;
    if (queue.some((q) => q.tid === trade.tid)) return;
    large++;
    queue.push({ ...trade, user: user.toLowerCase() });
    queue.sort((a, b) => b.notional - a.notional);
    queue.length = Math.min(queue.length, 20);
  }

  async function tick() {
    if (busy || !queue.length || now() < nextRequest) return;
    const item = queue.shift(), current = generation;
    busy = true;
    nextRequest = now() + 2000;
    try {
      const fills = await fetchFills(item.user);
      if (current !== generation) return;
      if (!Array.isArray(fills)) throw new Error('Invalid fills response');
      failure = '';
      checked++;
      const fill = fills.find((f) => String(f.tid) === String(item.tid)) ||
        fills.find((f) => f.hash === item.hash && f.coin === item.coin && Number(f.px) === item.price);
      const event = classifyFill(fill);
      if (!fill) {
        if (!item.retried) queue.push({ ...item, retried: true, notional: 0 }); else notFound++;
      } else if (!event) other++;
      if (event) { matched++; onEvent({ ...event, price: item.price, time: item.time, user: item.user }); }
    } catch (error) {
      if (current === generation) { failure = `Classification unavailable: ${error.message}`; nextRequest = now() + 30000; }
    } finally {
      busy = false;
      if (current === generation) onStatus(failure || `${large} large trades seen · ${checked} checked · ${matched} classified · ${other} plain buy/sell · ${notFound} fill not found${noWallet ? ` · ${noWallet} without wallet data` : ''} · ${queue.length} waiting`);
    }
  }

  return { reset, add, tick };
}

if (typeof module !== 'undefined') module.exports = { classifyFill, createEventClassifier };
