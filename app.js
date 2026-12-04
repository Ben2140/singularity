const tickers = [
  { s: 'NVDA', n: 'NVIDIA Corporation', p: 142.87, c: 2.48, v: 38.2, bars: [35,48,42,61,55,73,64,82,74,92] },
  { s: 'TSLA', n: 'Tesla, Inc.', p: 352.56, c: 1.92, v: 24.6, bars: [68,57,72,54,65,75,62,81,73,89] },
  { s: 'AMD', n: 'Advanced Micro Devices', p: 164.23, c: 1.36, v: 18.9, bars: [32,45,38,57,51,67,58,77,69,83] },
  { s: 'PLTR', n: 'Palantir Technologies', p: 98.41, c: .84, v: 16.1, bars: [52,46,63,56,71,61,78,67,84,76] },
  { s: 'AAPL', n: 'Apple Inc.', p: 214.32, c: .62, v: 14.4, bars: [43,54,47,63,56,69,61,74,66,79] },
  { s: 'META', n: 'Meta Platforms, Inc.', p: 678.19, c: .31, v: 11.8, bars: [49,57,52,66,59,68,61,73,66,76] },
  { s: 'AMZN', n: 'Amazon.com, Inc.', p: 223.45, c: -.18, v: 10.7, bars: [76,67,73,61,68,55,62,49,56,45] },
  { s: 'MSFT', n: 'Microsoft Corporation', p: 488.72, c: -.42, v: 9.3, bars: [69,74,62,70,56,64,51,59,46,50] },
  { s: 'COIN', n: 'Coinbase Global, Inc.', p: 312.65, c: -.76, v: 7.8, bars: [85,76,80,68,74,61,68,54,59,44] },
  { s: 'SMCI', n: 'Super Micro Computer', p: 48.91, c: -1.14, v: 6.2, bars: [78,69,74,62,68,56,64,50,54,39] }
];
const headlines = [
  { category: 'BREAKING', kind: 'breaking', source: 'Reuters', time: '2m ago', text: 'Fed officials signal data-dependent approach as markets weigh rate path', symbols: 'SPY · TLT' },
  { category: 'EARNINGS', kind: 'all', source: 'Bloomberg', time: '8m ago', text: 'Chipmakers lead early session gains as AI infrastructure demand stays firm', symbols: 'NVDA · AMD' },
  { category: 'MACRO', kind: 'macro', source: 'CNBC', time: '14m ago', text: 'Treasury yields edge lower ahead of this week’s inflation reading', symbols: 'TLT · DXY' },
  { category: 'COMPANY', kind: 'all', source: 'AP News', time: '21m ago', text: 'Major technology names in focus after fresh analyst price-target updates', symbols: 'AAPL · MSFT · META' }
];
const posts = [
  { handle: '@marketdepth', initials: 'MD', color: 'purple', symbol: 'NVDA', side: 'LONG', mood: 'bullish', age: '1m', text: 'Watching that 140 level closely. Volume is telling the story today.', likes: 128, replies: 24 },
  { handle: '@tape_reader', initials: 'TR', color: 'blue', symbol: 'TSLA', side: 'SHORT', mood: 'bearish', age: '4m', text: 'Taking some risk off into resistance. Keeping the stop tight.', likes: 86, replies: 17 },
  { handle: '@optionsatlas', initials: 'OA', color: 'orange', symbol: 'AMD', side: 'LONG', mood: 'bullish', age: '7m', text: 'Calls picking up into the close. Interesting positioning in semis.', likes: 64, replies: 9 },
  { handle: '@macro_mia', initials: 'MM', color: 'green', symbol: 'SPY', side: 'SHORT', mood: 'bearish', age: '11m', text: 'Staying cautious until we get the inflation print. Cash is a position.', likes: 43, replies: 12 }
];
const $ = (selector) => document.querySelector(selector);
let filter = 'all', newsFilter = 'all', socialFilter = 'all', selected = 'NVDA', remaining = 15;
const money = (value) => `$${value.toFixed(2)}`;
function sparkline(values, positive) {
  const points = values.map((v, i) => `${i * 8},${28 - v * .25}`).join(' ');
  return `<svg class="spark ${positive ? 'up' : 'down'}" viewBox="0 0 72 30" aria-label="Simulated 15 second ticks"><polyline points="${points}"/></svg>`;
}
function renderTickers() {
  const query = $('#search').value.trim().toLowerCase();
  let list = [...tickers];
  if (filter === 'gainers') list = list.filter((t) => t.c > 0);
  if (filter === 'active') list.sort((a, b) => b.v - a.v);
  list = list.filter((t) => t.s.toLowerCase().includes(query) || t.n.toLowerCase().includes(query));
  $('#ticker-rows').innerHTML = list.map((t, i) => `<tr data-symbol="${t.s}" class="${selected === t.s ? 'selected' : ''}" tabindex="0"><td class="rank">${String(i + 1).padStart(2, '0')}</td><td><b class="symbol">${t.s}</b><small class="company">${t.n}</small></td><td class="right mono">${money(t.p)}</td><td class="right"><span class="change ${t.c >= 0 ? 'gain' : 'loss'}">${t.c > 0 ? '+' : ''}${t.c.toFixed(2)}%</span></td><td>${sparkline(t.bars, t.c >= 0)}</td><td class="right mono volume">${t.v.toFixed(1)}M</td></tr>`).join('');
  $('#empty').hidden = list.length > 0;
  $('#ticker-rows').querySelectorAll('tr').forEach((row) => {
    row.addEventListener('click', () => { selected = row.dataset.symbol; updateSelected(); renderTickers(); });
    row.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); row.click(); } });
  });
}
function updateSelected() {
  const t = tickers.find((item) => item.s === selected);
  $('#selected-symbol').textContent = t.s;
  $('#selected-name').textContent = t.n;
  $('#selected-price').textContent = money(t.p);
  $('#selected-price').className = t.c >= 0 ? 'gain' : 'loss';
}
function renderNews() {
  const list = headlines.filter((h) => newsFilter === 'all' || h.kind === newsFilter);
  $('#news-count').textContent = String(list.length).padStart(2, '0');
  $('#news-list').innerHTML = list.map((h) => `<article class="headline"><div class="headline-meta"><b class="category ${h.category.toLowerCase()}">${h.category}</b><time>${h.time}</time></div><h3>${h.text}</h3><div class="source"><span class="source-icon">${h.source[0]}</span>${h.source}<span class="muted">·</span><b>${h.symbols}</b></div></article>`).join('');
}
function renderPosts() {
  const list = posts.filter((post) => socialFilter === 'all' || post.mood === socialFilter);
  $('#trade-list').innerHTML = list.map((p) => `<article class="post"><div class="post-head"><span class="avatar ${p.color}">${p.initials}</span><div class="author"><b>${p.handle}</b><small>${p.age} ago</small></div><span class="trade-tag ${p.mood}">${p.side} ${p.symbol}</span></div><p>${p.text}</p><div class="post-foot"><span>♡ ${p.likes}</span><span>◌ ${p.replies} replies</span><span class="origin">social</span></div></article>`).join('');
}
function updateClock() {
  $('#clock').textContent = `${new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date())} ET`;
}
function tick() {
  tickers.forEach((t) => {
    t.p = Math.max(.01, t.p + (Math.random() - .49) * t.p * .0014);
    t.c = Math.max(-4, Math.min(4, t.c + (Math.random() - .5) * .1));
    t.bars.push(Math.max(8, Math.min(96, t.bars.at(-1) + (Math.random() - .48) * 16)));
    t.bars.shift();
  });
  renderTickers(); updateSelected(); remaining = 15;
}
document.querySelectorAll('.filter').forEach((button) => button.addEventListener('click', () => {
  filter = button.dataset.filter;
  document.querySelectorAll('.filter').forEach((item) => item.classList.toggle('active', item === button));
  renderTickers();
}));
$('#search').addEventListener('input', renderTickers);
document.querySelectorAll('.news-filter').forEach((button) => button.addEventListener('click', () => {
  newsFilter = button.dataset.news;
  document.querySelectorAll('.news-filter').forEach((item) => item.classList.toggle('active', item === button));
  renderNews();
}));
document.querySelectorAll('.social-filter').forEach((button) => button.addEventListener('click', () => {
  socialFilter = button.dataset.social;
  document.querySelectorAll('.social-filter').forEach((item) => item.classList.toggle('active', item === button));
  renderPosts();
}));
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); $('#search').focus(); }
  if (event.key === 'Escape' && document.activeElement === $('#search')) { $('#search').value = ''; renderTickers(); $('#search').blur(); }
});
renderTickers(); renderNews(); renderPosts(); updateSelected(); updateClock();
setInterval(updateClock, 1000);
setInterval(() => { remaining -= 1; $('#countdown').textContent = `Next tick in ${remaining}s`; if (remaining <= 0) tick(); }, 1000);
