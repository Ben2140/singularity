const RSS_BRIDGE = 'https://api.rss2json.com/v1/api.json?rss_url=';
const NEWS_LIMIT = 18;
const BREAKING_LIMIT = 6;
const BREAKING_WINDOW_MS = 60 * 60 * 1000;
const X_ACCOUNTS = ['tradfi', 'DeItaone', 'FirstSquawk', 'financialjuice', 'unusual_whales'];
const BREAKING_FEEDS = [
  ...X_ACCOUNTS.map((account) => ({ name: `X · @${account}`, x: account, hosts: ['x.com', 'twitter.com'] })),
  { name: 'TradFi (Telegram)', telegram: 'trad_fin', hosts: ['t.me'] },
  { name: 'Unfolded (Telegram)', telegram: 'unfolded', hosts: ['t.me'] },
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss', hosts: ['cointelegraph.com'] },
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', hosts: ['coindesk.com'] },
  { name: 'Decrypt', url: 'https://decrypt.co/feed', hosts: ['decrypt.co'] },
  { name: 'Google News', url: 'https://news.google.com/rss/search?q=crypto+OR+bitcoin+OR+ethereum+when:1h&hl=en-US&gl=US&ceid=US:en', hosts: ['news.google.com'] }
];
const ASSET_NAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', XRP: 'Ripple', DOGE: 'Dogecoin', BNB: 'BNB', HYPE: 'Hyperliquid', ADA: 'Cardano', AVAX: 'Avalanche', LINK: 'Chainlink' };
// Active partner promos shown after the intro headline, e.g. { name: 'Propr', text: '20% OFF NOW', url: 'https://app.propr.xyz/r/CR2140' }
const PROMOS = [];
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
function newsFeedUrl(symbols) {
  const terms = symbols.map((symbol) => ASSET_NAMES[symbol] || symbol).join(' OR ');
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`${terms} when:1d`)}&hl=en-US&gl=US&ceid=US:en`;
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
async function fetchFeed(feedUrl) {
  const response = await fetch(`${RSS_BRIDGE}${encodeURIComponent(feedUrl)}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Feed request failed (${response.status})`);
  const data = await response.json();
  if (data.status !== 'ok' || !Array.isArray(data.items)) throw new Error(data.message || 'Feed is unavailable');
  return data.items;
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
function makeNewsItem(item, options = {}) {
  const article = document.createElement('article');
  article.className = `headline live-event${options.breaking ? ' breaking-event' : ''}`;
  const time = document.createElement('time');
  time.textContent = relativeTime(item.pubDate);
  article.timeEl = time;
  if (options.breaking) {
    const meta = document.createElement('div');
    meta.className = 'headline-meta';
    const tag = document.createElement('b');
    tag.className = 'category';
    tag.textContent = options.fresh ? 'BREAKING' : 'LATEST';
    meta.append(tag);
    article.append(meta);
    article.tagEl = tag;
  }
  const title = document.createElement('h3');
  const fullTitle = textOnly(item.title) || 'Untitled headline';
  const separator = fullTitle.lastIndexOf(' - ');
  const suffix = separator >= 0 ? fullTitle.slice(separator + 3) : '';
  const sourceName = textOnly(options.source || item.author || suffix || 'Financial media');
  title.textContent = suffix && suffix.toLowerCase() === sourceName.toLowerCase()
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
  title.append(' ', source, ' ', time);
  article.append(title);
  return article;
}
function renderPromo() {
  const slot = $feeds('#promo');
  if (!slot) return;
  const promo = PROMOS.find((entry) => entry && entry.name && entry.text);
  if (!promo) { slot.hidden = true; return; }
  const label = `(${promo.name} ${promo.text})`;
  const url = safeLink(promo.url, ['propr.xyz', 'breakoutprop.com', 'kraken.com', 'hyperliquid.xyz', 'hyperdash.com', 'based.one']);
  if (url) {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.textContent = label;
    slot.replaceChildren(anchor);
  } else slot.textContent = label;
  slot.hidden = false;
}
// Referral links fill the headlines panel while it is empty; otherwise they show in Liquidations until events arrive.
function syncReferrals() {
  const slot = $feeds('#liquidation-referrals');
  if (!slot) return;
  const hasHeadlines = Boolean($feeds('#news-list').querySelector('.headline'));
  const hasLiquidations = Boolean($feeds('#liquidation-list').querySelector('.liq-row'));
  slot.hidden = !hasHeadlines || hasLiquidations;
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
function restoreMarketNews() {
  const cached = feedCache.read('wickbreaker-market-news-v1');
  if (!Array.isArray(cached)) return;
  const entries = cached.slice(0, NEWS_LIMIT).map((entry) => ({
    item: cachedNewsItem(entry?.item),
    symbols: Array.isArray(entry?.symbols) ? entry.symbols.filter((symbol) => typeof symbol === 'string').slice(0, 10) : []
  })).filter((entry) => entry.item && entry.symbols.length);
  if (!entries.length) return;
  $feeds('#news-list').replaceChildren(...entries.map((entry) => {
    const node = makeNewsItem(entry.item, { symbols: entry.symbols });
    node.timeEl.textContent += ' · cached';
    return node;
  }));
  $feeds('#news-count').textContent = String(entries.length).padStart(2, '0');
  $feeds('#news-updated').textContent = 'Cached';
  syncReferrals();
}
function onTopAssets(symbols) {
  if (symbols.join(',') !== topSymbols.join(',') && $feeds('#news-list').querySelector('.headline')) {
    $feeds('#news-updated').textContent = 'Previous markets';
  }
  topSymbols = symbols;
  loadNews();
}
async function loadNews() {
  const list = $feeds('#news-list');
  if (!topSymbols.length) return;
  const symbols = topSymbols, request = ++newsRequest;
  try {
    const items = await fetchFeed(newsFeedUrl(symbols));
    if (request !== newsRequest) return;
    const matched = items.map((item) => ({ item, symbols: matchSymbols(textOnly(item.title), symbols) }))
      .filter((entry) => entry.symbols.length).slice(0, NEWS_LIMIT);
    if (matched.length) {
      list.replaceChildren(...matched.map((entry) => makeNewsItem(entry.item, { symbols: entry.symbols })));
      feedCache.write('wickbreaker-market-news-v1', matched.map((entry) => ({ item: cachedNewsItem(entry.item), symbols: entry.symbols })));
      $feeds('#news-count').textContent = String(matched.length).padStart(2, '0');
      $feeds('#news-updated').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      syncReferrals();
    } else if (!list.querySelector('.headline')) {
      $feeds('#news-updated').textContent = 'No matching headlines';
    }
  } catch (error) {
    if (request !== newsRequest) return;
    $feeds('#news-updated').textContent = list.querySelector('.headline') ? 'Saved · retrying…' : 'Retrying…';
  }
}
let breakingNodes = new Map();
let breakingEntries = [];
function renderBreaking(entries) {
  const list = $feeds('#breaking-list'), now = Date.now();
  const known = breakingNodes, next = new Map(), hadItems = known.size > 0;
  for (const entry of entries) {
    const key = textOnly(entry.item.title).toLowerCase(), isFresh = now - entry.time <= BREAKING_WINDOW_MS;
    let node = known.get(key);
    if (node) {
      node.tagEl.textContent = isFresh ? 'BREAKING' : 'LATEST';
      node.timeEl.textContent = `${relativeTime(entry.item.pubDate)}${entry.cached ? ' · cached' : ''}`;
    } else {
      node = makeNewsItem(entry.item, { breaking: true, fresh: isFresh, source: entry.feed.name, hosts: entry.feed.hosts });
      if (entry.cached) node.timeEl.textContent += ' · cached';
      if (hadItems && !entry.cached) node.className += ' new-item';
    }
    next.set(key, node);
  }
  breakingNodes = next;
  list.replaceChildren(...next.values());
}
function restoreBreaking() {
  const cached = feedCache.read('wickbreaker-breaking-v1');
  if (!Array.isArray(cached)) return;
  breakingEntries = cached.slice(0, BREAKING_LIMIT).map((entry) => {
    const item = cachedNewsItem(entry?.item), feed = BREAKING_FEEDS.find((source) => source.name === entry?.source);
    return item && feed ? { item, feed, time: parseFeedDate(item.pubDate).getTime(), cached: true } : null;
  }).filter(Boolean).sort((a, b) => b.time - a.time);
  if (breakingEntries.length) {
    renderBreaking(breakingEntries);
    $feeds('#breaking-updated').textContent = 'Cached';
  }
}
async function loadBreaking() {
  const list = $feeds('#breaking-list');
  const results = await Promise.allSettled(BREAKING_FEEDS.map((feed) => fetchBreakingSource(feed).then((items) => items.map((item) => ({ item, feed })))));
  const loaded = results.filter((result) => result.status === 'fulfilled');
  const seen = new Set(), now = Date.now();
  const fresh = [...loaded.flatMap((result) => result.value), ...breakingEntries]
    .map((entry) => ({ ...entry, time: parseFeedDate(entry.item.pubDate).getTime() }))
    .filter((entry) => Number.isFinite(entry.time) && entry.time <= now + 60000)
    .sort((a, b) => b.time - a.time)
    .filter((entry) => {
      const key = textOnly(entry.item.title).toLowerCase();
      return key && !seen.has(key) && seen.add(key);
    }).slice(0, BREAKING_LIMIT);
  if (!loaded.length) {
    $feeds('#breaking-updated').textContent = 'Retrying…';
    return;
  }
  if (fresh.length) {
    breakingEntries = fresh;
    renderBreaking(fresh);
    feedCache.write('wickbreaker-breaking-v1', fresh.map((entry) => ({ item: cachedNewsItem(entry.item), source: entry.feed.name })));
  } else showNewsMessage(list, 'No breaking stories available yet.');
  const note = loaded.length < results.length ? ` · ${loaded.length}/${results.length} sources` : '';
  $feeds('#breaking-updated').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${note}`;
}
renderPromo();
restoreMarketNews();
restoreBreaking();
loadBreaking();
setInterval(loadNews, 120000);
setInterval(loadBreaking, 30000);
