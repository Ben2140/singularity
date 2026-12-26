'use strict';

// Key price levels (daily/weekly/weekend) from UTC daily candles, shared by the Markets hover card and liquidation alerts.
const KL_DAY = 86400000;
const KL_TTL_MS = 5 * 60000;
const KL_FAILURE_TTL_MS = 60000;
const KL_MATCH_PCT = 0.15;
const KL_KINDS = ['High', 'Low', 'Open'];

function klWeekStart(today) {
  return today - ((new Date(today).getUTCDay() + 6) % 7) * KL_DAY;
}
function klWeekendStart(today) {
  return today - ((new Date(today).getUTCDay() + 1) % 7) * KL_DAY;
}
// Candles are { t, o, h, l } with UTC-midnight timestamps. Returns [{ scope, kind, value }].
function computeKeyLevels(candles, now = Date.now()) {
  const today = Math.floor(now / KL_DAY) * KL_DAY;
  const valid = (Array.isArray(candles) ? candles : []).filter((c) => c && Number.isFinite(c.t) && c.t % KL_DAY === 0 && c.t <= today
    && [c.o, c.h, c.l].every((v) => Number.isFinite(v) && v > 0) && c.h >= c.l).sort((a, b) => a.t - b.t);
  const levels = [];
  const add = (scope, kind, value) => { if (Number.isFinite(value) && value > 0) levels.push({ scope, kind, value }); };
  const daily = valid.find((c) => c.t === today), previous = valid.find((c) => c.t === today - KL_DAY);
  if (daily) { add('Daily', 'High', daily.h); add('Daily', 'Low', daily.l); add('Daily', 'Open', daily.o); }
  if (previous) { add('Previous Day', 'High', previous.h); add('Previous Day', 'Low', previous.l); }
  const week = valid.filter((c) => c.t >= klWeekStart(today));
  if (week.length) {
    add('Weekly', 'High', Math.max(...week.map((c) => c.h)));
    add('Weekly', 'Low', Math.min(...week.map((c) => c.l)));
    if (week[0].t === klWeekStart(today)) add('Weekly', 'Open', week[0].o);
  }
  const saturday = klWeekendStart(today);
  const weekend = valid.filter((c) => c.t >= saturday && c.t < saturday + 2 * KL_DAY);
  if (weekend.some((c) => c.t === saturday) && (today === saturday || weekend.some((c) => c.t === saturday + KL_DAY))) {
    add('Weekend', 'High', Math.max(...weekend.map((c) => c.h)));
    add('Weekend', 'Low', Math.min(...weekend.map((c) => c.l)));
    add('Weekend', 'Open', weekend.find((c) => c.t === saturday).o);
  }
  return levels;
}
// The current day and week extremes also include the live price, which the cached candles may not have seen yet.
function extendKeyLevels(levels, price, now = Date.now()) {
  if (!(price > 0)) return levels;
  const utcDay = new Date(now).getUTCDay();
  const scopes = ['Daily', 'Weekly', ...(utcDay === 0 || utcDay === 6 ? ['Weekend'] : [])];
  return levels.map((level) => scopes.includes(level.scope) && level.kind === 'High' && price > level.value ? { ...level, value: price, isNew: true }
    : scopes.includes(level.scope) && level.kind === 'Low' && price < level.value ? { ...level, value: price, isNew: true } : level);
}
function klPrice(value) {
  return `$${value.toLocaleString('en-US', value >= 100 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: value >= 1 ? 2 : 6 })}`;
}
// Finds the level nearest to `price` (within `pct` percent) plus every level sharing that price, e.g. "Daily/Weekly Low".
function matchKeyLevels(price, levels, pct = KL_MATCH_PCT) {
  if (!(price > 0) || !Array.isArray(levels)) return null;
  const near = levels.filter((level) => Math.abs(price - level.value) / level.value * 100 <= pct)
    .sort((a, b) => Math.abs(price - a.value) - Math.abs(price - b.value));
  if (!near.length) return null;
  const anchor = near[0].value;
  const cluster = near.filter((level) => Math.abs(level.value - anchor) / anchor * 100 <= pct);
  const label = KL_KINDS.map((kind) => {
    const matches = cluster.filter((level) => level.kind === kind);
    return [true, false].map((isNew) => {
      const scopes = [...new Set(matches.filter((level) => Boolean(level.isNew) === isNew).map((level) => level.scope))];
      return scopes.length ? `${isNew ? 'New ' : ''}${scopes.join('/')} ${kind}` : '';
    }).filter(Boolean).join(' / ');
  }).filter(Boolean).join(' / ');
  return { label, value: anchor, count: cluster.length, text: `Key Level${cluster.length > 1 ? 's' : ''}: ${label} at ${klPrice(anchor)}` };
}
function groupKeyLevels(levels, pct = KL_MATCH_PCT) {
  const grouped = [];
  for (const kind of KL_KINDS) {
    const remaining = levels.filter((level) => level.kind === kind).sort((a, b) => b.value - a.value);
    while (remaining.length) {
      const cluster = [remaining.shift()];
      for (let i = remaining.length - 1; i >= 0; i--) {
        if (Math.abs(cluster[0].value - remaining[i].value) / cluster[0].value * 100 <= pct) {
          cluster.push(remaining.splice(i, 1)[0]);
        }
      }
      const fresh = [...new Set(cluster.filter((level) => level.isNew).map((level) => level.scope))];
      const established = [...new Set(cluster.filter((level) => !level.isNew).map((level) => level.scope))];
      const scopes = [fresh.length && `New ${fresh.join('/')}`, established.join('/')].filter(Boolean).join(' / ');
      grouped.push({ kind, levels: cluster, value: cluster[0].value, label: `${scopes} ${kind}` });
    }
  }
  return grouped.sort((a, b) => b.value - a.value);
}

const klCache = new Map();
async function klJSON(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
async function klHyperliquid(coin) {
  const end = Date.now();
  const rows = await klJSON('https://api.hyperliquid.xyz/info', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'candleSnapshot', req: { coin, interval: '1d', startTime: end - 10 * KL_DAY, endTime: end } })
  });
  if (!Array.isArray(rows)) throw new Error('Unexpected candle response');
  return rows.map((c) => ({ t: Number(c.t), o: Number(c.o), h: Number(c.h), l: Number(c.l) }));
}
async function klBinance(symbol) {
  const rows = await klJSON(`https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=1d&limit=10`);
  if (!Array.isArray(rows)) throw new Error('Unexpected candle response');
  return rows.map((c) => ({ t: Number(c?.[0]), o: Number(c?.[1]), h: Number(c?.[2]), l: Number(c?.[3]) }));
}
// `ids` is { hl, binance }: the market name on each exchange. Results are cached and shared by concurrent callers.
function loadKeyLevels(ids) {
  const key = `${ids.hl || ''}|${ids.binance || ''}`;
  const hit = klCache.get(key);
  if (hit && Date.now() - hit.time < (hit.ok ? KL_TTL_MS : KL_FAILURE_TTL_MS)) return hit.promise;
  const entry = { time: Date.now(), ok: true };
  entry.promise = (async () => {
    const sources = [ids.hl && (() => klHyperliquid(ids.hl)), ids.binance && (() => klBinance(ids.binance))].filter(Boolean);
    for (const source of sources) {
      try {
        const levels = computeKeyLevels(await source());
        if (levels.length) return levels;
      } catch (error) { console.warn('Key levels unavailable', error); }
    }
    entry.ok = false;
    return [];
  })();
  klCache.set(key, entry);
  if (klCache.size > 300) klCache.delete(klCache.keys().next().value);
  return entry.promise;
}

if (typeof module !== 'undefined') module.exports = { computeKeyLevels, extendKeyLevels, matchKeyLevels, groupKeyLevels, klPrice, loadKeyLevels };
