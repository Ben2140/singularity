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

function createEventClassifier({ fetchFills, onEvent, onStatus, minNotional = 10000, intervalMs = 2000, now = Date.now }) {
  const queue = [];
  let generation = 0, busy = false, nextRequest = 0, checked = 0, matched = 0, failure = '', large = 0, noWallet = 0, notFound = 0, other = 0, dropped = 0;

  function enqueue(item) {
    queue.push(item);
    queue.sort((a, b) => b.notional - a.notional);
    if (queue.length > 100) { queue.pop(); dropped++; }
  }

  function reset() {
    generation++;
    queue.length = 0;
    checked = 0;
    matched = 0;
    large = 0; noWallet = 0; notFound = 0; other = 0; dropped = 0;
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
    enqueue({ ...trade, user: user.toLowerCase(), maker: typeof maker === 'string' && /^0x[0-9a-f]{40}$/i.test(maker) ? maker.toLowerCase() : null });
  }

  async function tick() {
    if (busy || !queue.length || now() < nextRequest) return;
    const item = queue.shift(), current = generation;
    busy = true;
    nextRequest = now() + intervalMs;
    const publish = (trade, event, fill, user) => {
      matched++;
      onEvent({ ...event, coin: trade.coin, price: Number(fill.px), time: Number(fill.time) || trade.time, user });
    };
    try {
      let fills;
      try {
        const earliest = queue.reduce((time, candidate) => candidate.user === item.user && Number.isFinite(candidate.time) ? Math.min(time, candidate.time) : time, item.time);
        fills = await fetchFills(item.user, earliest);
        if (!Array.isArray(fills)) throw new Error('Invalid fills response');
      } catch (error) {
        if (current === generation) { enqueue(item); failure = `Classification unavailable: ${error.message}`; nextRequest = now() + 30000; }
        return;
      }
      if (current !== generation) return;
      failure = '';
      checked++;
      const batch = [item];
      for (let i = queue.length - 1; i >= 0; i--) {
        const candidate = queue[i];
        if (candidate.user === item.user && fills.some((f) => candidate.tid != null && f.coin === candidate.coin && String(f.tid) === String(candidate.tid))) {
          batch.push(candidate);
          queue.splice(i, 1);
        }
      }
      for (const trade of batch) {
        const fill = fills.find((f) => trade.tid != null && f.coin === trade.coin && String(f.tid) === String(trade.tid));
        let event = null;
        const liquidatedUser = fill?.liquidation?.liquidatedUser;
        if (typeof liquidatedUser === 'string' && [trade.user, trade.maker].includes(liquidatedUser.toLowerCase()) && ['A', 'B'].includes(fill.side)) {
          const isLiquidated = liquidatedUser.toLowerCase() === trade.user;
          const side = (fill.side === 'A') === isLiquidated ? 'LONG' : 'SHORT';
          const notional = Number(fill.px) * Number(fill.sz);
          if (Number.isFinite(notional) && notional > 0) {
            event = { kind: 'LIQUIDATION', label: `LIQUIDATED ${side}`, side, notional, points: 10 };
          }
        } else if (!fill?.liquidation && !trade.liquidationOnly) {
          event = classifyFill(fill);
        }
        if (!fill) {
          if (!trade.retried) enqueue({ ...trade, retried: true });
          else {
            notFound++;
            if (!trade.liquidationOnly && trade.maker && trade.maker !== trade.user) {
              enqueue({ ...trade, user: trade.maker, maker: trade.user, liquidationOnly: true, retried: false });
            }
          }
        } else if (trade.liquidationOnly) {
          if (event?.kind === 'LIQUIDATION') publish(trade, event, fill, liquidatedUser.toLowerCase());
          else if (trade.pendingEvent) publish(trade, trade.pendingEvent.event, trade.pendingEvent.fill, trade.pendingEvent.user);
          else other++;
        } else if (event?.kind === 'LIQUIDATION') {
          publish(trade, event, fill, liquidatedUser.toLowerCase());
        } else if (trade.maker && trade.maker !== trade.user) {
          enqueue({
            ...trade,
            user: trade.maker,
            maker: trade.user,
            liquidationOnly: true,
            retried: false,
            pendingEvent: event ? { event, fill, user: trade.user } : null
          });
        } else if (event) {
          publish(trade, event, fill, trade.user);
        } else {
          other++;
        }
      }
    } finally {
      busy = false;
      if (current === generation) onStatus(failure || `${large} large trades seen · ${checked} accounts checked · ${matched} classified · ${other} plain buy/sell · ${notFound} fill not found${noWallet ? ` · ${noWallet} without wallet data` : ''}${dropped ? ` · ${dropped} dropped` : ''} · ${queue.length} waiting`);
    }
  }

  return { reset, add, tick };
}

if (typeof module !== 'undefined') module.exports = { classifyFill, createEventClassifier };
