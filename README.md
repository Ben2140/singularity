# Wickbreaker — Perpetual Positions

This version displays only Hyperliquid perpetual account positions—long or short—and numeric price levels. It does not show spot balances or buy/sell tape.

## Important data limitation

Hyperliquid's public API provides a public `clearinghouseState` snapshot for a specified account address, but not a global all-trader position or liquidation feed. Enter a public address to see that account's selected perpetual market position (size and entry price), refreshed every five seconds. No wallet connection or signature is needed. A liquidation feed for every account cannot be provided by the official public endpoint, so the app does not invent liquidation events.

Open interest is market-wide outstanding perp contracts, not long-versus-short totals. Daily and weekend key levels are displayed with numeric USD prices (for example, `Daily High @ $47,300`) and drawn numerically on the chart.

Deploy with GitHub Pages or open `index.html`. If the browser still shows a previous version, do a hard refresh; the stylesheet and script now have versioned URLs to avoid stale cached assets.
