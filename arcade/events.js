'use strict';

function classifyFill(fill) {
  if (!fill || typeof fill.dir !== 'string') return null;
  const dir = fill.dir, pnl = Number(fill.closedPnl);
  const notional = Number(fill.px) * Number(fill.sz);
  if (!(notional > 0)) return null;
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
    if (!Array.isArray(trade.users)) { noWallet++; return; }
    const takerIndex = trade.side === 'B' ? 0 : trade.side === 'A' ? 1 : -1;
    if (takerIndex < 0) return;
    const user = trade.users[takerIndex], maker = trade.users[1 - takerIndex];
    if (typeof user !== 'string' || !/^0x[0-9a-f]{40}$/i.test(user)) return;
    if (queue.some((q) => q.tid === trade.tid)) return;
    large++;
    queue.push({ ...trade, user: user.toLowerCase(), maker: typeof maker === 'string' && /^0x[0-9a-f]{40}$/i.test(maker) ? maker.toLowerCase() : null });
    queue.sort((a, b) => b.notional - a.notional);
    queue.length = Math.min(queue.length, 20);
  }

  async function tick() {
    if (busy || !queue.length || now() < nextRequest) return;
    const item = queue.shift(), current = generation;
    busy = true;
    nextRequest = now() + 2000;
    const publish = (event, fill, user) => {
      matched++;
      onEvent({ ...event, coin: item.coin, price: Number(fill.px), time: Number(fill.time) || item.time, user });
    };
    try {
      const fills = await fetchFills(item.user);
      if (current !== generation) return;
      if (!Array.isArray(fills)) throw new Error('Invalid fills response');
      failure = '';
      checked++;
      const fill = fills.find((f) => item.tid != null && f.coin === item.coin && String(f.tid) === String(item.tid));
      let event = null;
      const liquidatedUser = fill?.liquidation?.liquidatedUser;
      if (typeof liquidatedUser === 'string' && [item.user, item.maker].includes(liquidatedUser.toLowerCase()) && ['A', 'B'].includes(fill.side)) {
        const isLiquidated = liquidatedUser.toLowerCase() === item.user;
        const side = (fill.side === 'A') === isLiquidated ? 'LONG' : 'SHORT';
        const notional = Number(fill.px) * Number(fill.sz);
        if (Number.isFinite(notional) && notional > 0) {
          event = { kind: 'LIQUIDATION', label: `LIQUIDATED ${side}`, side, notional, points: 10 };
        }
      } else if (!fill?.liquidation && !item.liquidationOnly) {
        event = classifyFill(fill);
      }
      if (!fill) {
        if (!item.retried) queue.push({ ...item, retried: true, notional: 0 });
        else {
          notFound++;
          if (!item.liquidationOnly && item.maker && item.maker !== item.user) {
            queue.push({ ...item, user: item.maker, maker: item.user, liquidationOnly: true, retried: false });
          }
        }
      } else {
        if (item.liquidationOnly) {
          if (event?.kind === 'LIQUIDATION') publish(event, fill, liquidatedUser.toLowerCase());
          else if (item.pendingEvent) publish(item.pendingEvent.event, item.pendingEvent.fill, item.pendingEvent.user);
          else other++;
        } else if (event?.kind === 'LIQUIDATION') {
          publish(event, fill, liquidatedUser.toLowerCase());
        } else if (item.maker && item.maker !== item.user) {
          queue.push({
            ...item,
            user: item.maker,
            maker: item.user,
            liquidationOnly: true,
            retried: false,
            pendingEvent: event ? { event, fill, user: item.user } : null
          });
          queue.sort((a, b) => b.notional - a.notional);
          queue.length = Math.min(queue.length, 20);
        } else if (event) {
          publish(event, fill, item.user);
        } else {
          other++;
        }
      }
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
