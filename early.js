'use strict';

// Flags sampled profitable wallets that built a position shortly before a headline was published.
// Public fills cannot show why a trade was made, so this is never evidence of inside information.
const EARLY_WINDOW_MS = 6 * 3600000;
const EARLY_NEWS_AGE_MS = 24 * 3600000;
const EARLY_MIN_NOTIONAL = 50000;
const EARLY_MIN_MOVE_PCT = 0.5;
const EARLY_SCAN_MS = 15 * 60000;
const EARLY_REQUEST_GAP_MS = 6000;
// Recap headlines are written after a move, so positions "before" them prove little.
const EARLY_RECAP = /\b(why|after|following|here'?s what|recap)\b/i;
const EARLY_BULLISH = /\b(surg\w*|soar\w*|rall(y|ies|ied)|jump\w*|spik\w*|approv\w*|record high|breakout)\b/i;
const EARLY_BEARISH = /\b(crash\w*|plung\w*|plummet\w*|tumbl\w*|slump\w*|hack\w*|exploit\w*|lawsuit|delist\w*|sell[- ]?off)\b/i;

// Net position built in the window before a headline, if it is large enough and has since paid off.
function earlyTrade(fills, event, price) {
  const window = fills.filter(fill => typeof fill?.coin === 'string' && fill.coin.split(':').at(-1) === event.coin
    && /Long|Short/.test(fill.dir) && fill.time >= event.time - EARLY_WINDOW_MS && fill.time < event.time - 60000)
    .sort((a, b) => a.time - b.time);
  const signed = fill => Number(fill.sz) * (fill.side === 'B' ? 1 : -1);
  const net = window.reduce((sum, fill) => sum + signed(fill), 0);
  const last = window.at(-1);
  // Closing an opposite position is not a new bet.
  if (!net || !((Number(last.startPosition) + signed(last)) * net > 0)) return null;
  const long = net > 0;
  if (long ? EARLY_BEARISH.test(event.title) : EARLY_BULLISH.test(event.title)) return null;
  const adds = window.filter(fill => signed(fill) * net > 0);
  const size = adds.reduce((sum, fill) => sum + Number(fill.sz), 0);
  const entry = adds.reduce((sum, fill) => sum + Number(fill.sz) * Number(fill.px), 0) / size;
  const notional = Math.abs(net) * entry;
  const movePct = (price / entry - 1) * 100 * (long ? 1 : -1);
  if (!(notional >= EARLY_MIN_NOTIONAL) || !(movePct >= EARLY_MIN_MOVE_PCT)) return null;
  return { long, entry, notional, movePct, leadMs: event.time - adds[0].time };
}
// Best three wallets per ticker, each matched to the earliest headline it was ahead of.
function findEarlyWallets(wallets, events, prices, now = Date.now()) {
  const found = new Map();
  const usable = events.filter(event => now - event.time <= EARLY_NEWS_AGE_MS && !EARLY_RECAP.test(event.title))
    .sort((a, b) => a.time - b.time);
  for (const coin of new Set(usable.map(event => event.coin))) {
    const matches = [];
    for (const { address, fills, account } of wallets) {
      for (const event of usable) {
        const trade = event.coin === coin && earlyTrade(fills, event, prices.get(coin));
        if (!trade) continue;
        matches.push({ address, account, coin, title: event.title, ...trade });
        break;
      }
    }
    if (matches.length) found.set(coin, matches.sort((a, b) => b.movePct - a.movePct).slice(0, 3));
  }
  return found;
}

let earlyFound = new Map();
const earlyWallets = new Map();
let earlyScanned = 0, earlyBusy = false;

function earlyEvents() {
  const stories = [...recentStories,
    ...marketEntries.map(entry => ({ title: textOnly(entry.item.title), time: parseFeedDate(entry.item.pubDate).getTime() }))];
  return stories.flatMap(story => matchSymbols(story.title, currentMarketTopAssets)
    .map(coin => ({ coin, title: story.title, time: story.time })));
}
function updateEarly() {
  const prices = new Map([...latestItems].map(([coin, item]) => [coin, item.record.price]));
  earlyFound = findEarlyWallets([...earlyWallets.values()], earlyEvents(), prices);
  applyEarly();
  refreshKeyLevelCard();
}
// Fills are requested slowly to stay within Hyperliquid's rate limit.
async function refreshEarlyWallets() {
  if (earlyBusy || document.visibilityState === 'hidden' || !currentMarketTopAssets.length || !earlyEvents().length) return;
  earlyBusy = true;
  try {
    if (Date.now() - earlyScanned >= EARLY_SCAN_MS) {
      const sample = await loadWhales();
      const addresses = new Set(sample.accounts.map(account => account.address));
      for (const address of earlyWallets.keys()) if (!addresses.has(address)) earlyWallets.delete(address);
      for (const account of sample.accounts) {
        const cached = whaleFills(account.address) !== undefined;
        const fills = await loadWhaleFills(account.address);
        if (fills) earlyWallets.set(account.address, { address: account.address, account, fills });
        updateEarly();
        if (!cached) await new Promise(resolve => setTimeout(resolve, EARLY_REQUEST_GAP_MS));
      }
      earlyScanned = Date.now();
    }
    updateEarly();
  } catch (error) {
    console.warn('Early-positioning scan unavailable', error);
  } finally { earlyBusy = false; }
}
// Marks tickers that have early wallets; re-run after the market table redraws.
function applyEarly() {
  for (const row of document.querySelectorAll('#ticker-rows tr')) {
    const matches = earlyFound.get(row.dataset.coin), cell = row.children[0];
    let tag = cell.querySelector('.early-tag');
    if (!matches) { tag?.remove(); continue; }
    if (!tag) {
      tag = document.createElement('span');
      tag.className = 'early-tag';
      cell.append(tag);
    }
    tag.textContent = `◆ ${matches.length}`;
    tag.title = `${matches.length} profitable wallet${matches.length === 1 ? '' : 's'} possibly positioned ahead of a news/event headline; open the ticker for details`;
  }
}
function earlySection(coin) {
  const matches = earlyFound.get(coin);
  if (!matches) return null;
  const section = document.createElement('div');
  section.className = 'whale-section early-section';
  const line = (className, text) => {
    const node = document.createElement('p');
    node.className = className;
    node.textContent = text;
    return node;
  };
  section.append(line('early-title', '◆ POSSIBLE EARLY POSITIONING AHEAD OF NEWS/EVENTS'));
  for (const match of matches) {
    const row = document.createElement('div');
    row.className = 'whale-row';
    const link = document.createElement('a');
    link.href = `https://hyperdash.com/address/${match.address}?ref=cr2140`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `${match.address.slice(0, 8)}...${match.address.slice(-5)}`;
    const heading = line(match.long ? 'trader-positive' : 'trader-negative',
      ` ${match.long ? 'long' : 'short'} ${whaleMoney(match.notional)} · ${whaleHoldText(match.leadMs)} early · +${match.movePct.toFixed(1)}% since entry`);
    heading.prepend(link);
    row.append(heading, line('', `“${match.title}”`), line('', whalePnlLine(match.account)));
    section.append(row);
  }
  section.append(line('early-note', 'Public fills compared with headline publish times; a possible lead, not proof of inside information.'));
  return section;
}

if (typeof module !== 'undefined') module.exports = { findEarlyWallets };
if (typeof document !== 'undefined') {
  setTimeout(refreshEarlyWallets, 25000);
  setInterval(refreshEarlyWallets, 60000);
}
