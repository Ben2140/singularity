# Wickbreaker — Perp Watch

A clean read-only Hyperliquid market view. The main panel shows the long or short perpetual position for one public account address, selected perp market, entry price, and market open interest. Spot balances are not queried.

## Data availability

Hyperliquid does not provide a public global stream of every trader's positions or liquidations. Positions are account-specific; enter an address to load its public `clearinghouseState`. The page refreshes that perp snapshot every five seconds. Position-size changes are not automatically classified as liquidations.

To keep the activity panel useful when there are no recent watched-account position changes, it subscribes to a stablecoin-quoted Spot trade stream. The minimum visible notional steps from $10 million to $1 million and then $100,000 as the feed stays quiet. These are real Spot executions, explicitly labeled as Spot—not perp positions or liquidations. If a pair cannot be discovered or the stream cannot connect, the page reports that rather than inventing activity.

Daily high/open/low and the most recent UTC weekend high/open/low are loaded from Hyperliquid perpetual daily candles. Each level card displays its full name and numeric USD price.

Open `index.html` or deploy with GitHub Pages. No build step, wallet connection, signature, or order is required.

## Bull / Bear arcade

Open `arcade/` from the dashboard to play the trade-catching game. Choose BTC, ETH, or SOL and a Bull or Bear, then use the arrow keys, touch controls, or drag the character to catch public perpetual trade prints. The game subscribes to Hyperliquid's live WebSocket and polls recent trades if the stream is quiet or disconnected; it does not invent liquidations or place orders. The 60-second flow figures cover trades received while the page is open, not the complete market history.

The arcade queues up to 100 addresses from public perpetual trades, prioritizes larger trades, and requests at most one account snapshot per second. Recent snapshots are rechecked against incoming prices for up to 30 seconds; a position of any size within 2% of its estimated liquidation price becomes an amber five-point risk pellet and imminent alert only when that price is within 0.5% of a current key level. This is a partial sample, not market-wide coverage or a confirmed liquidation; account snapshots can become stale, the live reference may be the mid rather than mark, and liquidation prices can change with account conditions.

After 10 seconds without movement, the selected character smoothly chases the nearest approaching pellet or follows the live price when there are none; if no character is selected, the bull is chosen. Pellets use their execution price or estimated liquidation price for their vertical position. Moving takes over immediately. Autoplay pauses when the position card is open and stops following if the price is stale. Arcade levels use UTC perp candles and observed current-day trades: previous day is yesterday, Monday high and weekly open come from the current week's Monday, and weekend levels cover Saturday and Sunday.

### Position events (arcade)

Plain BUY/SELL prints no longer spawn pellets. Executions of $10k+ are sampled using account `userFillsByTime` (one lookup every 2s), including a possible counterparty lookup; each response is reused for matching queued trades from that account. These produce liquidation (10 pts), take-profit / cut-loss (3) and open/close (2) pellets, alongside amber sampled imminent-risk alerts (5). The Positions panel shows fill notional and execution price; open events may also show current leverage from a separate account snapshot, which can differ from leverage at execution. The liquidation panel shows confirmed individual fills of $50k+ with wallet and chart links, imminent Hyperliquid positions near a key level, and public liquidation events from Binance, Bybit, OKX and Bitget. Centralized-exchange events do not include trader positions or wallet addresses and may be aggregated or sampled. Hyperliquid alerts show the nearest current key level within 0.5% of the execution or estimated liquidation price; proximity does not imply direction. Feeds can miss events due to exchange aggregation, rate limits, split fills and backstop liquidations.
