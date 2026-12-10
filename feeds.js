const RSS_BRIDGE = 'https://api.rss2json.com/v1/api.json?rss_url=';
const NEWS_LIMIT = 18;
const BREAKING_LIMIT = 6;
const BREAKING_WINDOW_MS = 60 * 60 * 1000;
const BREAKING_FEEDS = [
  { name: 'TradFi (Telegram)', telegram: 'trad_fin', hosts: ['t.me'] },
  { name: 'Unfolded (Telegram)', telegram: 'unfolded', hosts: ['t.me'] },
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss', hosts: ['cointelegraph.com'] },
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', hosts: ['coindesk.com'] },
  { name: 'Decrypt', url: 'https://decrypt.co/feed', hosts: ['decrypt.co'] },
  { name: 'Google News', url: 'https://news.google.com/rss/search?q=crypto+OR+bitcoin+OR+ethereum+when:1h&hl=en-US&gl=US&ceid=US:en', hosts: ['news.google.com'] }
];
const ASSET_NAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', XRP: 'Ripple', DOGE: 'Dogecoin', BNB: 'BNB', HYPE: 'Hyperliquid', ADA: 'Cardano', AVAX: 'Avalanche', LINK: 'Chainlink' };
let topSymbols = [];
let newsRequest = 0;
const SOCIAL_FEEDS = [
  { name: 'Reddit · r/BitcoinMarkets', url: 'https://www.reddit.com/r/BitcoinMarkets/new/.rss?limit=25', hosts: ['reddit.com'] },
  { name: 'Reddit · r/CryptoCurrency', url: 'https://www.reddit.com/r/CryptoCurrency/new/.rss?limit=25', hosts: ['reddit.com'] },
  { name: 'Telegram · @trad_fin', telegram: 'trad_fin', hosts: ['t.me'] },
  { name: 'Telegram · @unfolded', telegram: 'unfolded', hosts: ['t.me'] }
];
let socialFilter = 'all';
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
const TELEGRAM_PROXIES = ['https://api.allorigins.win/raw?url=', 'https://corsproxy.io/?url='];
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
async function fetchTelegram(channel) {
  const target = encodeURIComponent(`https://t.me/s/${encodeURIComponent(channel)}`);
  let failure;
  for (const proxy of TELEGRAM_PROXIES) {
    try {
      const response = await fetch(`${proxy}${target}`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`Telegram request failed (${response.status})`);
      const posts = parseTelegramPosts(new DOMParser().parseFromString(await response.text(), 'text/html'));
      if (!posts.length) throw new Error('No public posts found');
      return posts;
    } catch (error) { failure = error; }
  }
  throw failure;
}
function makeNewsItem(item, options = {}) {
  const article = document.createElement('article');
  article.className = `headline live-event${options.breaking ? ' breaking-event' : ''}`;
  const meta = document.createElement('div');
  meta.className = 'headline-meta';
  const tag = document.createElement('b');
  tag.className = 'category';
  tag.textContent = options.breaking ? 'BREAKING' : (options.symbols || []).join(' · ') || 'MEDIA';
  const time = document.createElement('time');
  time.textContent = relativeTime(item.pubDate);
  meta.append(tag, time);
  const title = document.createElement('h3');
  title.textContent = textOnly(item.title) || 'Untitled headline';
  const source = document.createElement('div');
  source.className = 'source';
  source.textContent = options.source || textOnly(item.author || item.title?.split(' - ').at(-1) || 'Financial media');
  article.append(meta, title, source);
  const link = safeLink(item.link, options.hosts || ['news.google.com']);
  if (link) {
    const anchor = document.createElement('a');
    anchor.className = 'event-coverage';
    anchor.href = link;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.textContent = 'Read story ↗';
    article.append(anchor);
  }
  return article;
}
function showNewsMessage(list, text) {
  const message = document.createElement('p');
  message.className = 'live-empty';
  message.textContent = text;
  list.replaceChildren(message);
}
function onTopAssets(symbols) {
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
    if (matched.length) list.replaceChildren(...matched.map((entry) => makeNewsItem(entry.item, { symbols: entry.symbols })));
    else showNewsMessage(list, `No recent headlines mention ${symbols.join(', ')}.`);
    $feeds('#news-count').textContent = String(matched.length).padStart(2, '0');
    $feeds('#news-updated').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (error) {
    if (request !== newsRequest) return;
    if (!list.querySelector('.headline')) showNewsMessage(list, `Media headlines are temporarily unavailable. ${error.message}`);
    $feeds('#news-updated').textContent = 'Feed unavailable';
  }
}
async function loadBreaking() {
  const list = $feeds('#breaking-list');
  const results = await Promise.allSettled(BREAKING_FEEDS.map((feed) => (feed.telegram ? fetchTelegram(feed.telegram) : fetchFeed(feed.url)).then((items) => items.map((item) => ({ item, feed })))));
  const loaded = results.filter((result) => result.status === 'fulfilled');
  const seen = new Set(), now = Date.now();
  const fresh = loaded.flatMap((result) => result.value)
    .map((entry) => ({ ...entry, time: parseFeedDate(entry.item.pubDate).getTime() }))
    .filter((entry) => Number.isFinite(entry.time) && now - entry.time <= BREAKING_WINDOW_MS && entry.time <= now + 60000)
    .sort((a, b) => b.time - a.time)
    .filter((entry) => {
      const key = textOnly(entry.item.title).toLowerCase();
      return key && !seen.has(key) && seen.add(key);
    }).slice(0, BREAKING_LIMIT);
  if (!loaded.length) {
    if (!list.querySelector('.headline')) showNewsMessage(list, 'Breaking news sources are temporarily unavailable.');
    $feeds('#breaking-updated').textContent = 'Feeds unavailable';
    return;
  }
  if (fresh.length) list.replaceChildren(...fresh.map((entry) => makeNewsItem(entry.item, { breaking: true, source: entry.feed.name, hosts: entry.feed.hosts })));
  else showNewsMessage(list, 'No breaking stories in the last hour.');
  const note = loaded.length < results.length ? ` · ${loaded.length}/${results.length} sources` : '';
  $feeds('#breaking-updated').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${note}`;
}
function socialCall(item) {
  const title = textOnly(item.title);
  const symbols = matchSymbols(title, [...new Set([...Object.keys(ASSET_NAMES), ...topSymbols])]);
  const bullish = /\b(long|longing|buy|buying|bought|bullish)\b/i.test(title);
  const bearish = /\b(short|shorting|sell|selling|sold|bearish)\b/i.test(title);
  if (!symbols.length || bullish === bearish || /\b(no|not|never|don't|do not)\s+(?:\w+\s+){0,2}(long|longing|buy|buying|bought|bullish|short|shorting|sell|selling|sold|bearish)\b/i.test(title)) return null;
  return { symbols, mood: bullish ? 'bullish' : 'bearish' };
}
function makeSocialPost(entry) {
  const { item, feed, call, link } = entry;
  const article = document.createElement('article');
  article.className = 'post live-trade';
  const head = document.createElement('div');
  head.className = 'post-head';
  const avatar = document.createElement('span');
  avatar.className = 'avatar';
  avatar.textContent = feed.telegram ? 'TG' : 'r/';
  const author = document.createElement('div');
  author.className = 'author';
  const name = document.createElement('b');
  name.textContent = textOnly(item.author) || feed.name;
  const age = document.createElement('small');
  age.textContent = relativeTime(item.pubDate);
  author.append(name, age);
  const tag = document.createElement('span');
  tag.className = `social-tag ${call.mood}`;
  tag.textContent = `POSSIBLE ${call.mood === 'bullish' ? 'LONG / BUY' : 'SHORT / SELL'} · ${call.symbols.join(', ')}`;
  head.append(avatar, author, tag);
  const title = document.createElement('p');
  title.textContent = textOnly(item.title) || 'Untitled post';
  const footer = document.createElement('div');
  footer.className = 'post-foot';
  const community = document.createElement('span');
  community.textContent = feed.name;
  footer.append(community);
  if (link) {
    const anchor = document.createElement('a');
    anchor.href = link;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.textContent = 'Open post ↗';
    footer.append(anchor);
  }
  article.dataset.mood = call.mood;
  article.append(head, title, footer);
  return article;
}
function renderSocial(items) {
  const filtered = socialFilter === 'all' ? items : items.filter((item) => item.dataset.mood === socialFilter);
  const list = $feeds('#trade-list');
  if (filtered.length) list.replaceChildren(...filtered);
  else {
    const empty = document.createElement('p');
    empty.className = 'live-empty';
    empty.textContent = 'No posts in this filter right now.';
    list.replaceChildren(empty);
  }
}
let socialItems = [];
let socialRequest = 0;
async function loadSocial() {
  const request = ++socialRequest;
  const results = await Promise.allSettled(SOCIAL_FEEDS.map((feed) =>
    (feed.telegram ? fetchTelegram(feed.telegram) : fetchFeed(feed.url))
      .then((items) => items.map((item) => ({ item, feed })))));
  if (request !== socialRequest) return;
  const failed = SOCIAL_FEEDS.filter((_, index) => results[index].status === 'rejected');
  if (failed.length === SOCIAL_FEEDS.length) {
    $feeds('#flow-state').textContent = 'UNAVAILABLE';
    $feeds('#social-status').textContent = socialItems.length ? 'All sources unavailable; showing the previous results.' : 'All social sources are unavailable.';
    if (!socialItems.length) showNewsMessage($feeds('#trade-list'), 'Social sources are temporarily unavailable.');
    return;
  }
  const seen = new Set(), now = Date.now();
  const entries = results.filter((result) => result.status === 'fulfilled').flatMap((result) => result.value)
    .map((entry) => ({ ...entry, call: socialCall(entry.item), time: parseFeedDate(entry.item.pubDate).getTime(), link: safeLink(entry.item.link, entry.feed.hosts) }))
    .filter((entry) => entry.call && entry.link && Number.isFinite(entry.time) && now - entry.time <= 24 * 60 * 60 * 1000 && entry.time <= now + 60000)
    .sort((a, b) => b.time - a.time)
    .filter((entry) => {
      const url = new URL(entry.link);
      const key = `${url.hostname}${url.pathname}`.replace(/\/+$/, '').toLowerCase();
      return !seen.has(key) && seen.add(key);
    }).slice(0, 30);
  socialItems = entries.map(makeSocialPost);
  renderSocial(socialItems);
  $feeds('#flow-state').textContent = failed.length ? 'PARTIAL' : 'UPDATED';
  $feeds('#social-status').textContent = failed.length
    ? `Unavailable: ${failed.map((feed) => feed.name).join(', ')}.`
    : 'All public sources updated.';
}
document.querySelectorAll('.social-filter').forEach((button) => button.addEventListener('click', () => {
  socialFilter = button.dataset.social;
  document.querySelectorAll('.social-filter').forEach((item) => {
    item.classList.toggle('active', item === button);
    item.setAttribute('aria-pressed', String(item === button));
  });
  if ($feeds('#flow-state').textContent === 'UNAVAILABLE' && !socialItems.length) return;
  renderSocial(socialItems);
}));
loadBreaking();
loadSocial();
setInterval(loadNews, 120000);
setInterval(loadBreaking, 90000);
setInterval(loadSocial, 90000);
