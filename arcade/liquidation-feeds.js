'use strict';

const ASSETS = {
  BTC: { bybit: 'BTCUSDT', binance: 'btcusdt', okx: 'BTC-USDT-SWAP', bitget: 'BTCUSDT' },
  ETH: { bybit: 'ETHUSDT', binance: 'ethusdt', okx: 'ETH-USDT-SWAP', bitget: 'ETHUSDT' },
  SOL: { bybit: 'SOLUSDT', binance: 'solusdt', okx: 'SOL-USDT-SWAP', bitget: 'SOLUSDT' }
};

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function event(exchange, coin, side, price, quantity, time, notional) {
  const px = number(price), size = number(quantity), timestamp = number(time);
  if (!coin || !['LONG', 'SHORT'].includes(side) || px <= 0 || size <= 0) return null;
  return {
    exchange, coin, side, price: px, quantity: size,
    notional: Number.isFinite(notional) && notional > 0 ? notional : undefined,
    time: timestamp > 0 ? timestamp : Date.now()
  };
}

function fromOrderSide(side) {
  const normalized = String(side || '').toLowerCase();
  return normalized === 'buy' ? 'SHORT' : normalized === 'sell' ? 'LONG' : null;
}

function fromPositionSide(side) {
  const normalized = String(side || '').toLowerCase();
  return normalized === 'buy' ? 'LONG' : normalized === 'sell' ? 'SHORT' : null;
}

function assetFromSymbol(symbol) {
  const normalized = String(symbol || '').toUpperCase();
  return Object.keys(ASSETS).find((coin) => normalized === ASSETS[coin].bybit || normalized === `${coin}-USDT-SWAP`) || null;
}

function parseLiquidationMessage(exchange, message, selectedAsset, okxContractValue) {
  const payload = typeof message === 'string' ? JSON.parse(message) : message;
  if (!payload || !selectedAsset || !ASSETS[selectedAsset]) return [];
  let events = [];

  if (exchange === 'Bybit' && payload.topic === `allLiquidation.${ASSETS[selectedAsset].bybit}`) {
    const records = Array.isArray(payload.data) ? payload.data : [payload.data];
    events = records.map((item) => event(
      exchange, selectedAsset, fromPositionSide(item?.S), item?.p, item?.v, item?.T,
      number(item?.p) * number(item?.v)
    ));
  } else if (exchange === 'Binance') {
    const data = payload.data || payload;
    const order = data.o;
    const coin = assetFromSymbol(order?.s);
    if (data.e === 'forceOrder' && coin === selectedAsset) {
      const size = number(order.z) || number(order.q);
      const price = number(order.ap) || number(order.p);
      events = [event(exchange, coin, fromOrderSide(order.S), price, size, order.T || data.E, price * size)];
    }
  } else if (exchange === 'OKX' && payload.arg?.channel === 'liquidation-orders' && payload.arg.instType === 'SWAP' && Array.isArray(payload.data)) {
    for (const record of payload.data) {
      const coin = assetFromSymbol(record?.instId);
      if (coin !== selectedAsset) continue;
      for (const detail of record.details || []) {
        const side = ['long', 'short'].includes(String(detail.posSide).toLowerCase())
          ? String(detail.posSide).toUpperCase()
          : fromOrderSide(detail.side);
        const notional = number(detail.sz) * number(okxContractValue) * number(detail.bkPx);
        events.push(event(exchange, coin, side, detail.bkPx, detail.sz, detail.ts, notional));
      }
    }
  } else if (exchange === 'Bitget' && String(payload.arg?.topic).toLowerCase() === 'liquidation' && String(payload.arg?.instType).toLowerCase() === 'usdt-futures') {
    const data = payload.data;
    const records = Array.isArray(data) ? data : data ? [data] : [];
    events = records.map((item) => {
      const coin = assetFromSymbol(item?.symbol);
      const side = fromPositionSide(item?.side);
      const price = number(item?.price);
      const notional = number(item?.amount);
      const quantity = price > 0 ? notional / price : 0;
      return coin === selectedAsset
        ? event(exchange, coin, side, price, quantity, item?.ts || payload.ts, notional)
        : null;
    });
  }

  return events.filter(Boolean);
}

function createExchangeLiquidationFeeds({ onEvent, onStatus, WebSocketCtor = WebSocket, fetchFn = fetch, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
  const sources = ['Bybit', 'Binance', 'OKX', 'Bitget'];
  const entries = new Map();
  const retries = new Map(sources.map((source) => [source, 0]));
  const seen = new Map();
  let asset = 'BTC', generation = 0, stopped = true, okxContractValue, metadataTimer;
  let metadataStatus = 'WAITING';
  const status = Object.fromEntries(sources.map((source) => [source, 'WAITING']));

  function report() {
    onStatus(sources.map((source) => `${source} ${status[source]}${source === 'OKX' && metadataStatus !== 'READY' ? ` (contract value ${metadataStatus})` : ''}`).join(' · '));
  }

  async function loadOkxContractValue(current, coin) {
    try {
      const response = await fetchFn(`https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${ASSETS[coin].okx}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      const instrument = payload.data?.find((item) => item.instId === ASSETS[coin].okx);
      const value = number(instrument?.ctVal);
      if (payload.code !== '0' || instrument?.ctType !== 'linear' || instrument?.ctValCcy !== coin || value <= 0) throw new Error('Invalid contract metadata');
      if (stopped || current !== generation) return;
      okxContractValue = value;
      metadataStatus = 'READY';
      report();
      metadataTimer = setTimeoutFn(() => loadOkxContractValue(current, coin), 300000);
    } catch (error) {
      if (stopped || current !== generation) return;
      okxContractValue = undefined;
      metadataStatus = 'UNAVAILABLE; showing contracts';
      console.warn('OKX contract value unavailable', error);
      report();
      metadataTimer = setTimeoutFn(() => loadOkxContractValue(current, coin), 30000);
    }
  }

  function socketConfig(source) {
    if (source === 'Bybit') return {
      url: 'wss://stream.bybit.com/v5/public/linear',
      subscribe: (ws, coin) => ws.send(JSON.stringify({ op: 'subscribe', args: [`allLiquidation.${ASSETS[coin].bybit}`] })),
      unsubscribe: (ws, coin) => ws.send(JSON.stringify({ op: 'unsubscribe', args: [`allLiquidation.${ASSETS[coin].bybit}`] })),
      heartbeat: () => JSON.stringify({ op: 'ping' })
    };
    if (source === 'Binance') return {
      url: `wss://fstream.binance.com/ws/${ASSETS[asset].binance}@forceOrder`,
      heartbeat: () => null
    };
    if (source === 'OKX') return {
      url: 'wss://ws.okx.com:8443/ws/v5/public',
      subscribe: (ws) => ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'liquidation-orders', instType: 'SWAP' }] })),
      heartbeat: () => 'ping',
      isPong: (data) => data === 'pong',
      pong: () => 'pong'
    };
    return {
      url: 'wss://ws.bitget.com/v3/ws/public',
      subscribe: (ws) => ws.send(JSON.stringify({ op: 'subscribe', args: [{ instType: 'usdt-futures', topic: 'liquidation' }] })),
      heartbeat: () => 'ping',
      isPong: (data) => data === 'pong',
      pong: () => 'pong'
    };
  }

  function closeSource(source) {
    const entry = entries.get(source);
    if (!entry) return;
    if (entry.retryTimer) clearTimeoutFn(entry.retryTimer);
    if (entry.heartbeat) clearIntervalFn(entry.heartbeat);
    if (entry.socket) {
      entry.socket.onclose = null;
      entry.socket.close();
    }
    entries.delete(source);
  }

  function connect(source, current) {
    if (stopped || current !== generation) return;
    const config = socketConfig(source);
    const entry = { socket: null, retryTimer: null, heartbeat: null };
    entries.set(source, entry);
    status[source] = 'CONNECTING';
    report();
    try {
      const socket = new WebSocketCtor(config.url);
      entry.socket = socket;
      socket.addEventListener('open', () => {
        if (stopped || current !== generation || entries.get(source) !== entry) return;
        retries.set(source, 0);
        status[source] = config.subscribe ? 'SUBSCRIBING' : 'LIVE';
        if (config.subscribe) config.subscribe(socket, asset);
        if (config.heartbeat()) {
          entry.heartbeat = setIntervalFn(() => {
            if (socket.readyState === 1) socket.send(config.heartbeat());
          }, 25000);
        }
        report();
      });
      socket.addEventListener('message', (message) => {
        if (stopped || current !== generation || entries.get(source) !== entry) return;
        if (config.isPong?.(message.data)) return;
        let payload;
        try { payload = JSON.parse(message.data); }
        catch (error) {
          console.warn(`Could not parse ${source} liquidation message`, error);
          return;
        }
        if (payload.event === 'error' || (payload.op === 'subscribe' && payload.success === false)) {
          status[source] = 'SUBSCRIPTION FAILED';
          console.warn(`${source} liquidation subscription failed`, payload);
          report();
          return;
        }
        if (payload.event === 'subscribe' || (payload.op === 'subscribe' && payload.success === true)) {
          status[source] = 'LIVE';
          report();
          return;
        }
        for (const liquidation of parseLiquidationMessage(source, payload, asset, okxContractValue)) {
          const key = `${source}:${liquidation.coin}:${liquidation.side}:${liquidation.price}:${liquidation.quantity}:${liquidation.time}`;
          if (seen.has(key)) continue;
          seen.set(key, Date.now());
          if (seen.size > 2000) seen.delete(seen.keys().next().value);
          onEvent(liquidation);
        }
      });
      socket.addEventListener('error', () => {
        if (entries.get(source) !== entry) return;
        status[source] = 'RETRYING';
        report();
      });
      socket.addEventListener('close', () => {
        if (stopped || current !== generation || entries.get(source) !== entry) return;
        if (entry.heartbeat) clearIntervalFn(entry.heartbeat);
        status[source] = 'RETRYING';
        report();
        const retry = retries.get(source);
        retries.set(source, retry + 1);
        const delay = Math.min(30000, 1000 * (2 ** retry));
        entry.retryTimer = setTimeoutFn(() => connect(source, current), delay);
      });
    } catch (error) {
      status[source] = 'RETRYING';
      report();
      const retry = retries.get(source);
      retries.set(source, retry + 1);
      const delay = Math.min(30000, 1000 * (2 ** retry));
      entry.retryTimer = setTimeoutFn(() => connect(source, current), delay);
      console.warn(`${source} liquidation feed unavailable`, error);
    }
  }

  function start(nextAsset) {
    asset = ASSETS[nextAsset] ? nextAsset : 'BTC';
    stopped = false;
    generation++;
    const current = generation;
    if (metadataTimer) clearTimeoutFn(metadataTimer);
    okxContractValue = undefined;
    metadataStatus = 'LOADING';
    loadOkxContractValue(current, asset);
    for (const source of sources) {
      closeSource(source);
      connect(source, current);
    }
  }

  function stop() {
    stopped = true;
    generation++;
    if (metadataTimer) clearTimeoutFn(metadataTimer);
    metadataStatus = 'STOPPED';
    for (const source of sources) {
      closeSource(source);
      status[source] = 'STOPPED';
    }
    report();
  }

  return { start, setAsset: start, stop };
}

if (typeof module !== 'undefined') module.exports = { createExchangeLiquidationFeeds, parseLiquidationMessage };
