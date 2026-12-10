# Wickbreaker

The main dashboard brings together perpetual markets, crypto headlines from Google News RSS, and recent Reddit discussions. The News panel shows breaking stories published in the last hour from Cointelegraph, CoinDesk, Decrypt and Google News RSS, followed by headlines whose titles mention the top 10 markets (matched by ticker or common name, so coverage can miss stories that use other wording). The market panel discovers Hyperliquid's default and builder-deployed markets, including stock-linked perpetuals, and samples up to 50 markets by 24-hour volume from each of Hyperliquid and Binance USDT-margined futures. These stock-linked markets are derivatives, not stock exchange trades. Builder markets are shown without their DEX prefix and are combined with same-ticker markets. The panel sums trade counts from the last 15 completed one-minute candles for exact matching asset symbols and shows the top 10. The window advances approximately once a minute, so it can lag a real-time rolling window by up to one minute. Markets with incomplete candles are excluded, and missing or failed exchange data is reported; totals and rankings are limited to sampled markets. Prices are the Hyperliquid mark when available or Binance's last trade otherwise; Hyperliquid USDC and Binance USDT markets are combined without assuming the two stablecoins are identical. Binance may be inaccessible in some regions. Asset icons are served by jsDelivr, with an initial as a fallback. News and social feeds use the public rss2json service and report when unavailable. Social posts are discussions, not verified positions.

Open Perp Watch from the dashboard for the existing account and levels view, or open the Bull / Bear arcade to play.

## Perp Watch

A clean read-only Hyperliquid market view. The main panel shows the long or short perpetual position for one public account address, selected perp market, entry price, and market open interest. Spot balances are not queried.

## Data availability

Hyperliquid does not provide a public global stream of every trader's positions or liquidations. Positions are account-specific; enter an address to load its public `clearinghouseState`. The page refreshes that perp snapshot every five seconds. Position-size changes are not automatically classified as liquidations.

To keep the activity panel useful when there are no recent watched-account position changes, it subscribes to a stablecoin-quoted Spot trade stream. The minimum visible notional steps from $10 million to $1 million and then $100,000 as the feed stays quiet. These are real Spot executions, explicitly labeled as Spot—not perp positions or liquidations. If a pair cannot be discovered or the stream cannot connect, the page reports that rather than inventing activity.

Daily high/open/low and the most recent UTC weekend high/open/low are loaded from Hyperliquid perpetual daily candles. Each level card displays its full name and numeric USD price.

Open `index.html` for the dashboard or `perp-watch.html` for Perp Watch, or deploy with GitHub Pages. No build step, wallet connection, signature, or order is required.

## Bull / Bear arcade

Open `arcade/` from the dashboard to play the event-dodging game. Choose BTC, ETH, or SOL and a Bull or Bear, then tap the arena or press Space, Up, or W to flap against gravity. Dodge incoming position events, confirmed liquidations, and imminent-risk alerts to score one point each. Hitting an event or the floor ends the run; tap or flap again to restart. The feeds continue while the run is over. The game subscribes to Hyperliquid's live WebSocket and polls recent trades if the stream is quiet or disconnected; it does not invent liquidations or place orders. The 60-second flow figures cover trades received while the page is open, not the complete market history.

The arcade queues up to 100 addresses from public perpetual trades, prioritizes larger trades, and requests at most one account snapshot per second. Recent snapshots are rechecked against incoming prices for up to 30 seconds; a position of any size within 2% of its estimated liquidation price becomes an amber risk obstacle and imminent alert only when that price is within 0.5% of a current key level. This is a partial sample, not market-wide coverage or a confirmed liquidation; account snapshots can become stale, the live reference may be the mid rather than mark, and liquidation prices can change with account conditions.

The character stays in the middle while live-event obstacles approach randomly from either side at randomized heights. Their height is for gameplay and does not represent their execution or liquidation price. Double-tap an obstacle with a wallet to inspect its positions; gameplay pauses while the position card is open. Arcade levels use UTC perp candles and observed current-day trades: previous day is yesterday, Monday high and weekly open come from the current week's Monday, and weekend levels cover Saturday and Sunday.

### Position events (arcade)

Plain BUY/SELL prints do not spawn obstacles. Executions of $10k+ are sampled using account `userFillsByTime` (one lookup every 2s), including a possible counterparty lookup; each response is reused for matching queued trades from that account. These produce liquidation, take-profit / cut-loss and open/close obstacles, alongside amber sampled imminent-risk alerts. The Positions panel shows fill notional and execution price; open events may also show current leverage from a separate account snapshot, which can differ from leverage at execution. The liquidation panel shows confirmed individual fills of $50k+ with wallet and chart links, imminent Hyperliquid positions near a key level, and public liquidation events from Binance, Bybit, OKX and Bitget. Centralized-exchange events do not include trader positions or wallet addresses and may be aggregated or sampled. Hyperliquid alerts show the nearest current key level within 0.5% of the execution or estimated liquidation price; proximity does not imply direction. Feeds can miss events due to exchange aggregation, rate limits, split fills and backstop liquidations.

OKX linear swap contract counts are converted to dollar notional using OKX instrument contract values and the reported bankruptcy price. If instrument metadata is unavailable, the feed reports the count in contracts and retries. Pellets use separated lanes; when there is no room, lower-priority obstacles are omitted while their feed entries remain visible.
