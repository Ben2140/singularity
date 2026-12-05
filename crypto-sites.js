const sites = [
  { name: 'CoinGecko', category: 'Market data', description: 'Track prices, market caps, trading volume, and token data across the crypto market.', url: 'https://www.coingecko.com/', tags: ['prices', 'coins', 'market cap'], mark: '🦎', tone: 'mint', featured: true },
  { name: 'CoinMarketCap', category: 'Market data', description: 'Crypto prices, rankings, charts, market data, and project information.', url: 'https://coinmarketcap.com/', tags: ['prices', 'rankings', 'coins'], mark: '◉', tone: 'blue', featured: true },
  { name: 'TradingView', category: 'Market data', description: 'Interactive charts and market analysis for crypto and traditional markets.', url: 'https://www.tradingview.com/markets/cryptocurrencies/prices-all/', tags: ['charts', 'technical analysis'], mark: '◒', tone: 'green' },
  { name: 'DefiLlama', category: 'DeFi & on-chain', description: 'Open DeFi dashboards for TVL, protocols, stablecoins, yields, and more.', url: 'https://defillama.com/', tags: ['TVL', 'DeFi', 'yields'], mark: '🦙', tone: 'purple', featured: true },
  { name: 'Dune', category: 'DeFi & on-chain', description: 'Explore community-built dashboards and query public blockchain data.', url: 'https://dune.com/', tags: ['analytics', 'dashboards', 'on-chain'], mark: '◌', tone: 'blue' },
  { name: 'Etherscan', category: 'DeFi & on-chain', description: 'Search Ethereum transactions, addresses, tokens, and smart contracts.', url: 'https://etherscan.io/', tags: ['Ethereum', 'explorer', 'transactions'], mark: '◆', tone: 'gray' },
  { name: 'Solscan', category: 'DeFi & on-chain', description: 'A block explorer for Solana accounts, tokens, transactions, and programs.', url: 'https://solscan.io/', tags: ['Solana', 'explorer'], mark: '◎', tone: 'purple' },
  { name: 'Uniswap', category: 'DeFi & on-chain', description: 'Explore token markets and decentralized trading on supported networks.', url: 'https://app.uniswap.org/', tags: ['DEX', 'swap', 'Ethereum'], mark: '🦄', tone: 'pink' },
  { name: 'Aave', category: 'DeFi & on-chain', description: 'Explore decentralized lending and borrowing markets.', url: 'https://aave.com/', tags: ['lending', 'borrowing', 'DeFi'], mark: '👻', tone: 'blue' },
  { name: 'Binance', category: 'Exchanges', description: 'A global digital-asset exchange with spot and derivatives markets.', url: 'https://www.binance.com/', tags: ['exchange', 'trading'], mark: '◈', tone: 'yellow', featured: true },
  { name: 'Coinbase', category: 'Exchanges', description: 'Buy, sell, and manage digital assets with a publicly listed crypto company.', url: 'https://www.coinbase.com/', tags: ['exchange', 'buy crypto'], mark: 'C', tone: 'blue' },
  { name: 'Kraken', category: 'Exchanges', description: 'A long-running crypto exchange with spot and derivatives products.', url: 'https://www.kraken.com/', tags: ['exchange', 'trading'], mark: '◉', tone: 'purple' },
  { name: 'OKX', category: 'Exchanges', description: 'Digital-asset exchange and Web3 services.', url: 'https://www.okx.com/', tags: ['exchange', 'wallet', 'trading'], mark: '▦', tone: 'gray' },
  { name: 'CoinDesk', category: 'News & research', description: 'Reporting and analysis on digital assets and the wider crypto industry.', url: 'https://www.coindesk.com/', tags: ['news', 'markets', 'research'], mark: 'C', tone: 'blue', featured: true },
  { name: 'The Block', category: 'News & research', description: 'Crypto industry news, research, and data.', url: 'https://www.theblock.co/', tags: ['news', 'research', 'data'], mark: '▰', tone: 'gray' },
  { name: 'Bankless', category: 'News & research', description: 'Education, podcasts, and analysis focused on Ethereum and decentralized finance.', url: 'https://www.bankless.com/', tags: ['education', 'Ethereum', 'DeFi'], mark: '◉', tone: 'orange' },
  { name: 'Messari', category: 'News & research', description: 'Digital-asset research, project profiles, and market intelligence.', url: 'https://messari.io/', tags: ['research', 'data', 'projects'], mark: 'M', tone: 'green' },
  { name: 'MetaMask', category: 'Wallets & security', description: 'A self-custody wallet for exploring Ethereum and other supported networks.', url: 'https://metamask.io/', tags: ['wallet', 'self-custody', 'Ethereum'], mark: '🦊', tone: 'orange' },
  { name: 'Ledger', category: 'Wallets & security', description: 'Hardware wallets and resources for securing digital assets offline.', url: 'https://www.ledger.com/', tags: ['hardware wallet', 'security'], mark: '▣', tone: 'gray' },
  { name: 'Trezor', category: 'Wallets & security', description: 'Open-source hardware wallets for self-custody.', url: 'https://trezor.io/', tags: ['hardware wallet', 'security'], mark: '⬡', tone: 'green' },
  { name: 'Bitcoin.org', category: 'Learn', description: 'An introductory resource for learning how Bitcoin works.', url: 'https://bitcoin.org/', tags: ['Bitcoin', 'learn', 'beginner'], mark: '₿', tone: 'orange' },
  { name: 'Ethereum.org', category: 'Learn', description: 'The community-built guide to Ethereum, its ecosystem, and how to get started.', url: 'https://ethereum.org/', tags: ['Ethereum', 'learn', 'developer'], mark: '◆', tone: 'purple' },
  { name: 'CryptoPanic', category: 'News & research', description: 'A news aggregator for headlines and sentiment from across crypto media.', url: 'https://cryptopanic.com/', tags: ['news', 'aggregator', 'headlines'], mark: '◉', tone: 'green' },
  { name: 'Token Terminal', category: 'Market data', description: 'Compare crypto protocols with standardized financial and usage metrics.', url: 'https://tokenterminal.com/', tags: ['fundamentals', 'protocols', 'data'], mark: '▥', tone: 'blue' }
];

const categories = ['All sites', 'Market data', 'Exchanges', 'News & research', 'DeFi & on-chain', 'Wallets & security', 'Learn'];
const grid = document.querySelector('#site-grid');
const searchInput = document.querySelector('#site-search');
const categoryList = document.querySelector('#category-list');
const favoritesButton = document.querySelector('#favorites-toggle');
const favoriteCount = document.querySelector('#favorite-count');
const emptyState = document.querySelector('#empty-state');
let activeCategory = 'All sites';
let showFavorites = false;
let favorites = loadFavorites();

function loadFavorites() {
  try { return new Set(JSON.parse(localStorage.getItem('cryptoshelf-favorites') || '[]')); }
  catch { return new Set(); }
}
function saveFavorites() {
  try { localStorage.setItem('cryptoshelf-favorites', JSON.stringify([...favorites])); }
  catch { /* Favorites remain usable for this page view if storage is unavailable. */ }
}
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function renderCategories() {
  categoryList.innerHTML = categories.map((category) => `<button class="category-chip ${activeCategory === category ? 'active' : ''}" type="button" data-category="${escapeHTML(category)}" aria-pressed="${activeCategory === category}">${escapeHTML(category)}</button>`).join('');
}
function renderSites() {
  const query = searchInput.value.trim().toLowerCase();
  const filtered = sites.filter((site) => {
    const matchesCategory = activeCategory === 'All sites' || site.category === activeCategory;
    const matchesFavorite = !showFavorites || favorites.has(site.name);
    const searchable = `${site.name} ${site.category} ${site.description} ${site.tags.join(' ')}`.toLowerCase();
    return matchesCategory && matchesFavorite && searchable.includes(query);
  });
  document.querySelector('#site-count').textContent = String(sites.length);
  document.querySelector('#results-summary').textContent = `${filtered.length} ${filtered.length === 1 ? 'site' : 'sites'}${activeCategory !== 'All sites' ? ` in ${activeCategory}` : ''}${showFavorites ? ' · your favorites' : ''}`;
  favoriteCount.textContent = String(favorites.size);
  favoritesButton.setAttribute('aria-pressed', String(showFavorites));
  favoritesButton.classList.toggle('active', showFavorites);
  grid.innerHTML = filtered.map((site) => `<article class="site-card ${site.featured ? 'featured' : ''}">
    <div class="card-top"><span class="site-mark ${site.tone}" aria-hidden="true">${site.mark}</span><button class="favorite-button ${favorites.has(site.name) ? 'saved' : ''}" type="button" data-favorite="${escapeHTML(site.name)}" aria-label="${favorites.has(site.name) ? 'Remove' : 'Add'} ${escapeHTML(site.name)} ${favorites.has(site.name) ? 'from' : 'to'} favorites" aria-pressed="${favorites.has(site.name)}">${favorites.has(site.name) ? '♥' : '♡'}</button></div>
    <div class="card-label">${escapeHTML(site.category)}${site.featured ? '<span class="popular-label">POPULAR</span>' : ''}</div>
    <h3>${escapeHTML(site.name)}</h3><p class="card-description">${escapeHTML(site.description)}</p>
    <div class="card-bottom"><div class="tag-list">${site.tags.slice(0, 2).map((tag) => `<span>${escapeHTML(tag)}</span>`).join('')}</div><a class="visit-link" href="${escapeHTML(site.url)}" target="_blank" rel="noopener noreferrer" aria-label="Visit ${escapeHTML(site.name)} (opens in a new tab)">Visit site <span aria-hidden="true">↗</span></a></div>
  </article>`).join('');
  emptyState.hidden = filtered.length !== 0;
  grid.hidden = filtered.length === 0;
}

categoryList.addEventListener('click', (event) => {
  const button = event.target.closest('[data-category]');
  if (!button) return;
  activeCategory = button.dataset.category;
  renderCategories();
  renderSites();
});
searchInput.addEventListener('input', renderSites);
favoritesButton.addEventListener('click', () => { showFavorites = !showFavorites; renderSites(); });
grid.addEventListener('click', (event) => {
  const button = event.target.closest('[data-favorite]');
  if (!button) return;
  const name = button.dataset.favorite;
  favorites.has(name) ? favorites.delete(name) : favorites.add(name);
  saveFavorites();
  renderSites();
});
document.querySelector('#reset-filters').addEventListener('click', () => {
  activeCategory = 'All sites'; showFavorites = false; searchInput.value = '';
  renderCategories(); renderSites(); searchInput.focus();
});
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); searchInput.focus(); }
  if (event.key === 'Escape' && document.activeElement === searchInput) { searchInput.value = ''; renderSites(); searchInput.blur(); }
});
renderCategories();
renderSites();
