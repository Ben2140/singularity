const RSS_BRIDGE = 'https://api.rss2json.com/v1/api.json?rss_url=';
const NEWS_FEED = 'https://news.google.com/rss/search?q=crypto+OR+bitcoin+OR+ethereum+market+when:1d&hl=en-US&gl=US&ceid=US:en';
const SOCIAL_FEED = 'https://www.reddit.com/search.rss?q=crypto%20market&sort=new&t=day&limit=25';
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
function relativeTime(value) {
  const date = new Date(value);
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
function makeNewsItem(item) {
  const article = document.createElement('article');
  article.className = 'headline live-event';
  const meta = document.createElement('div');
  meta.className = 'headline-meta';
  const tag = document.createElement('b');
  tag.className = 'category';
  tag.textContent = 'MEDIA';
  const time = document.createElement('time');
  time.textContent = relativeTime(item.pubDate);
  meta.append(tag, time);
  const title = document.createElement('h3');
  title.textContent = textOnly(item.title) || 'Untitled headline';
  const source = document.createElement('div');
  source.className = 'source';
  source.textContent = textOnly(item.author || item.title?.split(' - ').at(-1) || 'Financial media');
  article.append(meta, title, source);
  const link = safeLink(item.link, ['news.google.com']);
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
async function loadNews() {
  const list = $feeds('#news-list');
  try {
    const items = await fetchFeed(NEWS_FEED);
    list.replaceChildren(...items.slice(0, 18).map(makeNewsItem));
    $feeds('#news-count').textContent = String(Math.min(items.length, 18)).padStart(2, '0');
    $feeds('#news-updated').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (error) {
    if (!list.querySelector('.headline')) {
      const message = document.createElement('p');
      message.className = 'live-empty';
      message.textContent = `Media headlines are temporarily unavailable. ${error.message}`;
      list.replaceChildren(message);
    }
    $feeds('#news-updated').textContent = 'Feed unavailable';
  }
}
function postMood(item) {
  const title = textOnly(item.title).toLowerCase();
  if (/\b(short|bear|sell|dump|down|crash|puts)\b/.test(title)) return 'bearish';
  if (/\b(long|bull|buy|pump|up|breakout|calls)\b/.test(title)) return 'bullish';
  return 'neutral';
}
function makeSocialPost(item) {
  const article = document.createElement('article');
  article.className = 'post live-trade';
  const head = document.createElement('div');
  head.className = 'post-head';
  const mood = postMood(item);
  const avatar = document.createElement('span');
  avatar.className = `avatar ${mood === 'bearish' ? 'orange' : 'green'}`;
  avatar.textContent = 'r/';
  const author = document.createElement('div');
  author.className = 'author';
  const name = document.createElement('b');
  name.textContent = item.author || 'Reddit user';
  const age = document.createElement('small');
  age.textContent = relativeTime(item.pubDate);
  author.append(name, age);
  head.append(avatar, author);
  const title = document.createElement('p');
  title.textContent = textOnly(item.title) || 'Untitled post';
  const footer = document.createElement('div');
  footer.className = 'post-foot';
  const community = document.createElement('span');
  community.textContent = 'REDDIT · SOCIAL';
  footer.append(community);
  const link = safeLink(item.link, ['reddit.com', 'www.reddit.com']);
  if (link) {
    const anchor = document.createElement('a');
    anchor.href = link;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.textContent = 'Open post ↗';
    footer.append(anchor);
  }
  article.dataset.mood = mood;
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
async function loadSocial() {
  try {
    const items = await fetchFeed(SOCIAL_FEED);
    socialItems = items.slice(0, 30).map(makeSocialPost);
    renderSocial(socialItems);
    $feeds('#flow-state').textContent = 'LIVE';
  } catch (error) {
    $feeds('#flow-state').textContent = 'UNAVAILABLE';
    if (!socialItems.length) {
      const message = document.createElement('p');
      message.className = 'live-empty';
      message.textContent = `Social posts are temporarily unavailable. ${error.message}`;
      $feeds('#trade-list').replaceChildren(message);
    }
  }
}
document.querySelectorAll('.social-filter').forEach((button) => button.addEventListener('click', () => {
  socialFilter = button.dataset.social;
  document.querySelectorAll('.social-filter').forEach((item) => item.classList.toggle('active', item === button));
  renderSocial(socialItems);
}));
loadNews();
loadSocial();
setInterval(loadNews, 120000);
setInterval(loadSocial, 90000);
