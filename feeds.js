const RSS_BRIDGE = 'https://api.rss2json.com/v1/api.json?rss_url=';
const NEWS_LIMIT = 3;
const BREAKING_LIMIT = 3;
const X_ACCOUNTS = ['tradfi', 'watcherguru', 'FirstSquawk', 'kobeissiletter', 'DeItaone', 'financialjuice', 'unusual_whales'];
const BREAKING_FEEDS = [
  ...X_ACCOUNTS.map((account) => ({ name: `X · @${account}`, x: account, hosts: ['x.com', 'twitter.com'] })),
  { name: 'TradFi (Telegram)', telegram: 'trad_fin', hosts: ['t.me'] },
  { name: 'Unfolded (Telegram)', telegram: 'unfolded', hosts: ['t.me'] },
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss', hosts: ['cointelegraph.com'] },
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', hosts: ['coindesk.com'] },
  { name: 'Decrypt', url: 'https://decrypt.co/feed', hosts: ['decrypt.co'] },
  { name: 'Google News', url: 'https://news.google.com/rss/search?q=crypto+OR+bitcoin+OR+ethereum+when:1h&hl=en-US&gl=US&ceid=US:en', hosts: ['news.google.com'] }
];
const ASSET_NAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', XRP: 'Ripple', DOGE: 'Dogecoin', BNB: 'BNB', HYPE: 'Hyperliquid', ADA: 'Cardano', AVAX: 'Avalanche', LINK: 'Chainlink',
  NVDA: 'Nvidia', TSLA: 'Tesla', AAPL: 'Apple', MSFT: 'Microsoft', AMZN: 'Amazon', GOOGL: 'Google', META: 'Meta', COIN: 'Coinbase', MSTR: 'MicroStrategy', HOOD: 'Robinhood', PLTR: 'Palantir', AMD: 'AMD', INTC: 'Intel', MU: 'Micron', SNDK: 'Sandisk', GOLD: 'Gold', SILVER: 'Silver' };
const MOVER_LIMIT = 3;
const UP_WORDS = /\b(surg\w*|soar\w*|rall(y|ies|ied)|jump\w*|spik\w*|climb\w*|gain\w*|rises?|rose|breakout|pumps?|approv\w*|inflows?|upgrade[sd]?|beats?|record high)\b/i;
const DOWN_WORDS = /\b(crash\w*|plung\w*|plummet\w*|dump\w*|drop\w*|falls?|fell|slid\w*|slump\w*|sinks?|tumbl\w*|hack\w*|exploit\w*|lawsuit|sued|outflows?|delist\w*|sell[- ]?off|downgrade\w*|miss(es|ed)?|liquidat\w*)\b/i;
const CAUSE_WORDS = /\b(why|after|as|amid|on|over|following|because|due to)\b/i;
let topSymbols = [];
let newsRequest = 0;
const $feeds = (selector) => document.querySelector(selector);

function textOnly(value) {
  const template = document.createElement('template');
  template.innerHTML = String(value || '');
  return (template.content.textContent || '').replace(/\s+/g, ' ').trim();
}
function safeLink(value, allowedHosts) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && allowedHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`)) ? url.href : '';
  } catch { return ''; }
}
function parseFeedDate(value) {
  const text = String(value || '');
  // rss2json returns UTC timestamps without a zone marker.
  return new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(text) ? `${text.replace(' ', 'T')}Z` : text);
}
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function matchSymbols(title, symbols) {
  return symbols.filter((symbol) => {
    const name = ASSET_NAMES[symbol];
    return new RegExp(`\\b${escapeRegExp(symbol)}\\b`).test(title)
      || (name && new RegExp(`\\b${escapeRegExp(name)}\\b`, 'i').test(title));
  });
}
function newsFeedUrl(symbols, moves = false) {
  const terms = symbols.map((symbol) => ASSET_NAMES[symbol] || symbol).join(' OR ');
  const query = moves ? `(${terms}) (surges OR jumps OR rallies OR plunges OR drops OR falls)` : terms;
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:1d`)}&hl=en-US&gl=US&ceid=US:en`;
}
function relativeTime(value) {
  const date = parseFeedDate(value);
  if (Number.isNaN(date.getTime())) return 'recent';
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}
// The RSS bridge caches each feed URL, so a per-minute parameter keeps polls from returning stale copies.
function freshUrl(url) {
  return `${url}${url.includes('?') ? '&' : '?'}_=${Math.floor(Date.now() / 60000)}`;
}
async function fetchBridge(feedUrl) {
  const response = await fetch(`${RSS_BRIDGE}${encodeURIComponent(freshUrl(feedUrl))}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Feed request failed (${response.status})`);
  const data = await response.json();
  if (data.status !== 'ok' || !Array.isArray(data.items)) throw new Error(data.message || 'Feed is unavailable');
  return data.items;
}
function parseRssItems(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  return [...doc.querySelectorAll('item')].map((item) => ({
    title: item.querySelector('title')?.textContent || '',
    pubDate: item.querySelector('pubDate')?.textContent || '',
    link: item.querySelector('link')?.textContent || '',
    author: item.querySelector('source')?.textContent || ''
  })).filter((item) => item.title && item.pubDate);
}
// Falls back to reading the RSS directly through a CORS proxy when the bridge is down.
async function fetchFeed(feedUrl) {
  try {
    return await fetchBridge(feedUrl);
  } catch (bridgeError) {
    console.warn('RSS bridge unavailable; trying direct feed', bridgeError);
    try { return await fetchViaProxy(freshUrl(feedUrl), parseRssItems, 'No feed items found'); } catch { throw bridgeError; }
  }
}
const TEXT_PROXIES = ['https://api.allorigins.win/raw?url=', 'https://corsproxy.io/?url='];
async function fetchViaProxy(target, parse, emptyMessage) {
  const encoded = encodeURIComponent(target);
  let failure;
  for (const proxy of TEXT_PROXIES) {
    try {
      const response = await fetch(`${proxy}${encoded}`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`Request failed (${response.status})`);
      const posts = parse(await response.text());
      if (!posts.length) throw new Error(emptyMessage);
      return posts;
    } catch (error) { failure = error; }
  }
  throw failure;
}
function parseTelegramPosts(doc) {
  return [...doc.querySelectorAll('.tgme_widget_message')].map((message) => {
    const text = (message.querySelector('.tgme_widget_message_text')?.textContent || '').replace(/\s+/g, ' ').trim();
    const date = message.querySelector('.tgme_widget_message_date');
    return {
      title: text.length > 240 ? `${text.slice(0, 237)}…` : text,
      pubDate: date?.querySelector('time')?.getAttribute('datetime') || '',
      link: date?.getAttribute('href') || ''
    };
  }).filter((post) => post.title && post.pubDate);
}
function fetchTelegram(channel) {
  return fetchViaProxy(`https://t.me/s/${encodeURIComponent(channel)}`,
    (html) => parseTelegramPosts(new DOMParser().parseFromString(html, 'text/html')), 'No public posts found');
}
function parseTweetDate(value) {
  const match = /^\w{3} (\w{3}) (\d{1,2}) (\d\d:\d\d:\d\d) \+0000 (\d{4})$/.exec(String(value || ''));
  const date = new Date(match ? `${match[1]} ${match[2]}, ${match[4]} ${match[3]} UTC` : value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}
function parseXTimeline(html, account) {
  const json = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (!json) return [];
  const entries = JSON.parse(json)?.props?.pageProps?.timeline?.entries;
  if (!Array.isArray(entries)) return [];
  return entries.map((entry) => entry?.content?.tweet).filter((tweet) => tweet && !tweet.retweeted_status && !tweet.in_reply_to_status_id_str
    && String(tweet.user?.screen_name || '').toLowerCase() === account.toLowerCase()).map((tweet) => {
    const text = textOnly(tweet.full_text || tweet.text).replace(/\s*https:\/\/t\.co\/\w+/g, '').trim();
    return {
      title: text.length > 240 ? `${text.slice(0, 237)}…` : text,
      pubDate: parseTweetDate(tweet.created_at),
      link: /^\d+$/.test(tweet.id_str || '') ? `https://x.com/${encodeURIComponent(account)}/status/${tweet.id_str}` : ''
    };
  }).filter((post) => post.title && post.pubDate);
}
function fetchX(account) {
  return fetchViaProxy(`https://syndication.twitter.com/srv/timeline-profile/screen-name/${encodeURIComponent(account)}?showReplies=false`,
    (html) => parseXTimeline(html, account), 'No public posts found');
}
function fetchBreakingSource(feed) {
  return feed.x ? fetchX(feed.x) : feed.telegram ? fetchTelegram(feed.telegram) : fetchFeed(feed.url);
}
function newsSource(item, feedName) {
  const title = textOnly(item.title);
  const separator = title.lastIndexOf(' - ');
  const suffix = separator >= 0 ? title.slice(separator + 3) : '';
  return textOnly((feedName === 'Google News' && (item.author || suffix)) || feedName || item.author || suffix || 'Financial media');
}
// Keeps the first (best ranked) entry from each source.
function onePerSource(entries, sourceOf) {
  const seen = new Set();
  return entries.filter((entry) => {
    const source = sourceOf(entry).toLowerCase();
    return !seen.has(source) && seen.add(source);
  });
}
function makeNewsItem(item, options = {}) {
  const article = document.createElement('article');
  article.className = `headline live-event${options.breaking ? ' breaking-event' : ''}`;
  const meta = document.createElement('div');
  meta.className = 'headline-meta';
  const tag = document.createElement('b');
  tag.className = 'category';
  tag.textContent = options.breaking && options.first ? 'BREAKING' : '';
  const time = document.createElement('time');
  time.textContent = relativeTime(item.pubDate);
  meta.append(tag, time);
  article.tagEl = tag;
  article.timeEl = time;
  article.pubDate = item.pubDate;
  const title = document.createElement('h3');
  const fullTitle = textOnly(item.title) || 'Untitled headline';
  const separator = fullTitle.lastIndexOf(' - ');
  const suffix = separator >= 0 ? fullTitle.slice(separator + 3) : '';
  const sourceName = newsSource(item, options.source);
  const headline = suffix && suffix.toLowerCase() === sourceName.toLowerCase()
    ? fullTitle.slice(0, separator) : fullTitle;
  const link = safeLink(item.link, options.hosts || ['news.google.com']);
  const source = document.createElement(link ? 'a' : 'span');
  source.className = 'source';
  source.textContent = sourceName;
  if (link) {
    source.href = link;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
  }
  if (options.breaking) {
    const text = document.createElement('span');
    const tail = document.createElement('span');
    const lastWord = document.createElement('span');
    tail.className = 'breaking-tail';
    title.title = headline;
    tail.append(lastWord, '\u00a0·\u00a0', source);
    title.append(text, tail);
    article.breakingHeadline = headline;
    article.breakingText = text;
    article.breakingLastWord = lastWord;
    article.breakingTitle = title;
    article.breakingSource = source;
    setBreakingHeadline(article, headline);
    article.append(meta, title);
  } else {
    title.textContent = headline;
    const sourceRow = document.createElement('div');
    sourceRow.className = 'headline-source';
    sourceRow.append(source);
    article.append(meta, title, sourceRow);
  }
  return article;
}
function setBreakingHeadline(article, value) {
  const index = value.search(/\S+$/);
  article.breakingText.textContent = index < 0 ? '' : value.slice(0, index);
  article.breakingLastWord.textContent = index < 0 ? value : value.slice(index);
}
function fitBreakingHeadline(article) {
  const title = article.breakingTitle, full = article.breakingHeadline, source = article.breakingSource;
  if (!title || !title.clientWidth || !title.clientHeight) return;
  source.style.marginLeft = '';
  setBreakingHeadline(article, full);
  const fits = () => title.scrollHeight <= title.clientHeight + 1 && title.scrollWidth <= title.clientWidth + 1;
  if (!fits()) {
    let low = 0, high = full.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      setBreakingHeadline(article, `${full.slice(0, middle).trimEnd()}…`);
      if (fits()) low = middle;
      else high = middle - 1;
    }
    setBreakingHeadline(article, `${full.slice(0, low).trimEnd()}…`);
  }
  const space = Math.floor(title.getBoundingClientRect().right - source.getBoundingClientRect().right - 1);
  if (space > 0) source.style.marginLeft = `${space}px`;
}
function showNewsMessage(list, text) {
  const message = document.createElement('p');
  message.className = 'live-empty';
  message.textContent = text;
  list.replaceChildren(message);
}
function cachedNewsItem(item) {
  if (!item || typeof item.title !== 'string' || !item.title.trim() || typeof item.pubDate !== 'string'
    || !Number.isFinite(parseFeedDate(item.pubDate).getTime()) || parseFeedDate(item.pubDate).getTime() > Date.now() + 60000) return null;
  return {
    title: item.title.slice(0, 1000), pubDate: item.pubDate,
    link: typeof item.link === 'string' ? item.link.slice(0, 2000) : '',
    author: typeof item.author === 'string' ? item.author.slice(0, 500) : ''
  };
}
const MAX_STORY_AGE_MS = 24 * 3600000;
const isRecentStory = (item) => Date.now() - parseFeedDate(item.pubDate).getTime() <= MAX_STORY_AGE_MS;
// Shows when the feed was checked and how old its newest story is, so unchanged feeds are not mistaken for fresh ones.
function stampNews(items, prefix) {
  const newest = Math.max(...items.map((item) => parseFeedDate(item.pubDate).getTime()));
  return `${prefix} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · latest ${relativeTime(new Date(newest).toISOString())}`;
}
function refreshNewsTimes() {
  document.querySelectorAll('#news-list .headline, #breaking-list .headline').forEach((node) => {
    if (node.timeEl && node.pubDate) node.timeEl.textContent = relativeTime(node.pubDate);
  });
}
const NEWS_STOP_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'is', 'of', 'on', 'the', 'to', 'with']);
function storyWords(item) {
  let title = textOnly(item.title);
  const suffix = title.lastIndexOf(' - ');
  if (suffix >= 0 && (String(item.link || '').includes('news.google.com/') || title.slice(suffix + 3).toLowerCase() === String(item.author || '').toLowerCase())) title = title.slice(0, suffix);
  title = title.replace(/^(breaking|just in|news)\s*[:\-]\s*/i, '');
  return title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter((word) => word && !NEWS_STOP_WORDS.has(word));
}
function sameStory(a, b) {
  const leftWords = storyWords(a), rightWords = storyWords(b);
  const left = new Set(leftWords), right = new Set(rightWords);
  if (!left.size || !right.size) return false;
  if (leftWords.join(' ') === rightWords.join(' ')) return true;
  const overlap = [...left].filter((word) => right.has(word)).length;
  const numbers = (words) => [...words].filter((word) => /\d/.test(word)).sort().join(' ');
  return Math.min(left.size, right.size) >= 4 && numbers(left) === numbers(right)
    && overlap / left.size >= 0.8 && overlap / right.size >= 0.8;
}
function uniqueStories(entries, excluded = []) {
  const selected = [];
  for (const entry of entries) {
    if (![...excluded, ...selected].some((other) => sameStory(entry.item, other.item))) selected.push(entry);
  }
  return selected;
}
let marketEntries = [];
let tickerChanges12h = new Map();
let tickerChanges12hUpdated = 0;
let tickerChanges12hBusy = false;
function tickerChange(symbol) {
  const change = typeof latestItems !== 'undefined' ? latestItems.get(symbol)?.record.change : null;
  return Number.isFinite(change) ? change : null;
}
function hourlyChange12h(candles, price, now = Date.now()) {
  const cutoff = now - 12 * 3600000;
  const opening = [...candles].filter(candle => candle.time <= cutoff && cutoff - candle.time <= 2 * 3600000)
    .sort((a, b) => b.time - a.time)[0]?.open;
  return opening > 0 && price > 0 ? (price / opening - 1) * 100 : null;
}
async function loadTickerChange12h(item, now) {
  const startTime = now - 13 * 3600000;
  if (item.source === 'Hyperliquid') {
    const candles = await hlInfo({ type: 'candleSnapshot', req: { coin: item.record.coin, interval: '1h', startTime, endTime: now } });
    return hourlyChange12h(candles.map(candle => ({ time: Number(candle.t), open: Number(candle.o) })), item.record.price, now);
  }
  const candles = await getJSON(`${BINANCE_API}/fapi/v1/klines?symbol=${encodeURIComponent(item.record.symbol)}&interval=1h&limit=14`);
  return hourlyChange12h(candles.map(candle => ({ time: Number(candle[0]), open: Number(candle[1]) })), item.record.price, now);
}
async function refreshTickerChanges12h() {
  if (tickerChanges12hBusy || !topSymbols.length || typeof hlInfo !== 'function' || typeof getJSON !== 'function') return;
  if (Date.now() - tickerChanges12hUpdated < 15 * 60000) return;
  tickerChanges12hBusy = true;
  const symbols = [...topSymbols], now = Date.now();
  try {
    const results = await Promise.allSettled(symbols.map(async symbol => {
      const item = latestItems.get(symbol);
      return item && [symbol, await loadTickerChange12h(item, now)];
    }));
    if (symbols.join(',') !== topSymbols.join(',')) return;
    const changes = new Map(results.filter(result => result.status === 'fulfilled' && Number.isFinite(result.value?.[1]))
      .map(result => result.value));
    if (!changes.size) {
      const failure = results.find(result => result.status === 'rejected');
      console.warn('12-hour ticker changes unavailable; retrying',
        failure?.reason || new Error('No hourly candles found near the 12-hour cutoff'));
      return;
    }
    tickerChanges12h = changes;
    tickerChanges12hUpdated = Date.now();
    if (marketEntries.length) renderMarketNews(marketEntries);
  } finally {
    tickerChanges12hBusy = false;
    if (symbols.join(',') !== topSymbols.join(',') && document.visibilityState !== 'hidden') refreshTickerChanges12h();
  }
}
function tickerChange12h(symbol) {
  const change = tickerChanges12h.get(symbol);
  return Number.isFinite(change) ? change : null;
}
// A headline may explain a move when it names the ticker and describes a move in the same direction.
function moveDriver(entry) {
  const title = textOnly(entry.item.title);
  let best = null;
  for (const symbol of entry.symbols) {
    const change = tickerChange12h(symbol);
    if (!change || !(change > 0 ? UP_WORDS : DOWN_WORDS).test(title)) continue;
    const score = Math.abs(change) * (CAUSE_WORDS.test(title) ? 2 : 1);
    if (!best || score > best.score) best = { symbol, change, score };
  }
  return best;
}
// Likely drivers of the biggest moves lead, one per ticker; everything else keeps its newest-first order.
function rankMarketNews(entries) {
  const ranked = entries.map(entry => ({ ...entry, driver: moveDriver(entry) }));
  const seen = new Set();
  const leads = ranked.filter(entry => entry.driver).sort((a, b) => b.driver.score - a.driver.score)
    .filter(entry => !seen.has(entry.driver.symbol) && seen.add(entry.driver.symbol));
  return [...leads, ...ranked.filter(entry => !leads.includes(entry))];
}
function renderMarketNews(entries) {
  marketEntries = entries;
  const ranked = onePerSource(rankMarketNews(uniqueStories(entries, breakingEntries)), (entry) => newsSource(entry.item));
  const items = ranked.slice(0, NEWS_LIMIT).map(({ item, driver }) => {
    const article = makeNewsItem(item);
    if (driver) article.tagEl.className = `category ${driver.change > 0 ? 'up' : 'down'}`;
    if (driver) article.tagEl.textContent = `${driver.change > 0 ? '▲' : '▼'} $${driver.symbol} ${driver.change > 0 ? '+' : ''}${driver.change.toFixed(2)}% 12H`;
    return article;
  });
  $feeds('#news-list').replaceChildren(...items);
  $feeds('#news-count').textContent = String(items.length).padStart(2, '0');
}
function restoreMarketNews() {
  const cached = feedCache.read('wickbreaker-market-news-v1');
  if (!Array.isArray(cached)) return;
  const entries = cached.map((entry) => ({
    item: cachedNewsItem(entry?.item),
    symbols: Array.isArray(entry?.symbols) ? entry.symbols.filter((symbol) => typeof symbol === 'string').slice(0, 10) : []
  })).filter((entry) => entry.item && entry.symbols.length && isRecentStory(entry.item))
    .sort((a, b) => parseFeedDate(b.item.pubDate) - parseFeedDate(a.item.pubDate));
  // Another tab may have saved an older list; never step back to it.
  const newest = (list) => Math.max(0, ...list.map((entry) => parseFeedDate(entry.item.pubDate).getTime()));
  if (!entries.length || newest(entries) < newest(marketEntries)) return;
  renderMarketNews(entries);
  $feeds('#news-updated').textContent = '';
}
function onTopAssets(symbols) {
  const changed = symbols.join(',') !== topSymbols.join(',');
  if (symbols.join(',') !== topSymbols.join(',') && $feeds('#news-list').querySelector('.headline')) {
    $feeds('#news-updated').textContent = 'Previous markets';
  }
  topSymbols = symbols;
  if (changed) tickerChanges12hUpdated = 0;
  refreshTickerChanges12h();
  loadNews();
}
async function loadNews() {
  const list = $feeds('#news-list');
  if (!topSymbols.length) return;
  const symbols = topSymbols, request = ++newsRequest;
  try {
    const movers = symbols.filter((symbol) => tickerChange(symbol))
      .sort((a, b) => Math.abs(tickerChange(b)) - Math.abs(tickerChange(a))).slice(0, MOVER_LIMIT);
    const feeds = [newsFeedUrl(symbols), ...(movers.length ? [newsFeedUrl(movers, true)] : [])];
    const results = await Promise.allSettled(feeds.map((url) => fetchFeed(url)));
    if (request !== newsRequest) return;
    const loaded = results.filter((result) => result.status === 'fulfilled');
    if (!loaded.length) throw results[0].reason;
    const items = loaded.flatMap((result) => result.value);
    const matched = items.map((item) => ({ item, symbols: matchSymbols(textOnly(item.title), symbols), time: parseFeedDate(item.pubDate).getTime() }))
      .filter((entry) => entry.symbols.length && Number.isFinite(entry.time) && entry.time <= Date.now() + 60000 && isRecentStory(entry.item))
      .sort((a, b) => b.time - a.time);
    if (matched.length) {
      renderMarketNews(matched);
      feedCache.write('wickbreaker-market-news-v1', uniqueStories(matched).slice(0, 30).map((entry) => ({ item: cachedNewsItem(entry.item), symbols: entry.symbols })));
      $feeds('#news-updated').textContent = stampNews(matched.map((entry) => entry.item), 'Checked');
    } else if (!list.querySelector('.headline')) {
      $feeds('#news-updated').textContent = 'No matching headlines';
    }
  } catch (error) {
    if (request !== newsRequest) return;
    console.warn('Market news unavailable; retrying', error);
    $feeds('#news-updated').textContent = list.querySelector('.headline') ? '' : 'Retrying…';
  }
}
let breakingNodes = new Map();
let breakingEntries = [];
let recentStories = [];
function renderBreaking(entries) {
  const list = $feeds('#breaking-list');
  const known = breakingNodes, next = new Map(), hadItems = known.size > 0;
  for (const [index, entry] of entries.entries()) {
    const key = `${textOnly(entry.item.title).toLowerCase()}|${entry.feed.name}|${entry.item.link || ''}`;
    let node = known.get(key);
    if (node) {
      node.tagEl.textContent = index === 0 ? 'BREAKING' : '';
      node.timeEl.textContent = relativeTime(entry.item.pubDate);
    } else {
      node = makeNewsItem(entry.item, { breaking: true, first: index === 0, source: entry.feed.name, hosts: entry.feed.hosts });
      if (hadItems && !entry.cached) node.className += ' new-item';
    }
    next.set(key, node);
  }
  breakingNodes = next;
  list.replaceChildren(...next.values());
  next.forEach(fitBreakingHeadline);
}
function latestBreaking(entries) {
  const newest = uniqueStories([...entries].sort((a, b) => b.time - a.time));
  return onePerSource(newest, (entry) => newsSource(entry.item, entry.feed.name)).slice(0, BREAKING_LIMIT);
}
function restoreBreaking() {
  const cached = feedCache.read('wickbreaker-breaking-v1');
  if (!Array.isArray(cached)) return;
  const restored = cached.map((entry) => {
    const item = cachedNewsItem(entry?.item), feed = BREAKING_FEEDS.find((source) => source.name === entry?.source);
    return item && feed ? { item, feed, time: parseFeedDate(item.pubDate).getTime(), cached: true } : null;
  }).filter(Boolean);
  // Merged with what is on screen, so a list saved by a lagging tab cannot roll stories back.
  breakingEntries = latestBreaking([...breakingEntries, ...restored]);
  if (breakingEntries.length) {
    renderBreaking(breakingEntries);
    if (marketEntries.length) renderMarketNews(marketEntries);
    $feeds('#breaking-updated').textContent = '';
  }
}
async function loadBreaking() {
  const list = $feeds('#breaking-list');
  const results = await Promise.allSettled(BREAKING_FEEDS.map((feed) => fetchBreakingSource(feed).then((items) => items.map((item) => ({ item, feed })))));
  const loaded = results.filter((result) => result.status === 'fulfilled');
  const now = Date.now();
  const ranked = uniqueStories([...loaded.flatMap((result) => result.value), ...breakingEntries]
    .map((entry) => ({ ...entry, time: parseFeedDate(entry.item.pubDate).getTime() }))
    .filter((entry) => Number.isFinite(entry.time) && entry.time <= now + 60000)
    .sort((a, b) => b.time - a.time));
  recentStories = ranked.map((entry) => ({ title: textOnly(entry.item.title), time: entry.time }));
  const fresh = latestBreaking(ranked);
  if (!loaded.length) {
    $feeds('#breaking-updated').textContent = 'Retrying…';
    return;
  }
  if (fresh.length) {
    breakingEntries = fresh;
    renderBreaking(fresh);
    if (marketEntries.length) renderMarketNews(marketEntries);
    feedCache.write('wickbreaker-breaking-v1', fresh.map((entry) => ({ item: cachedNewsItem(entry.item), source: entry.feed.name })));
  } else showNewsMessage(list, 'No breaking stories available yet.');
  const note = loaded.length < results.length ? ` · ${loaded.length}/${results.length} sources` : '';
  $feeds('#breaking-updated').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${note}`;
}
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => breakingNodes.forEach(fitBreakingHeadline)).observe($feeds('#breaking-list'));
} else if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => breakingNodes.forEach(fitBreakingHeadline));
}
if (document.fonts) document.fonts.ready.then(() => breakingNodes.forEach(fitBreakingHeadline));
restoreMarketNews();
restoreBreaking();
loadBreaking();
setInterval(() => { if (document.visibilityState !== 'hidden') loadNews(); }, 60000);
setInterval(() => { if (document.visibilityState !== 'hidden') loadBreaking(); }, 30000);
setInterval(() => { if (document.visibilityState !== 'hidden') refreshNewsTimes(); }, 30000);
setInterval(() => { if (document.visibilityState !== 'hidden') refreshTickerChanges12h(); }, 5 * 60000);
let newsResumeTimer;
document.addEventListener('visibilitychange', () => {
  clearTimeout(newsResumeTimer);
  if (document.visibilityState !== 'visible') return;
  newsResumeTimer = setTimeout(() => {
    if (document.visibilityState !== 'visible') return;
    refreshNewsTimes();
    loadBreaking();
    loadNews();
    refreshTickerChanges12h();
  }, 1000);
});
// Another tab saved newer headlines: show them without waiting for this tab's next poll.
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('storage', (event) => {
    if (event.key === 'wickbreaker-market-news-v1') restoreMarketNews();
    if (event.key === 'wickbreaker-breaking-v1') restoreBreaking();
  });
}
