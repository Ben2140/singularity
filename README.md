# Wickbreaker — Perpetuals with Spot Whale Fallback

The primary data view is a watched Hyperliquid account's perpetual position (long or short), refreshed from its public account state. The public API does not provide an all-user positions or global liquidation feed, so this page does not claim that public spot trades are liquidations.

When the watched perp has no position or is quiet, the game falls back to **real spot-market prints** to keep the arena active. Spot prints are shown separately and labeled `SPOT`, never as long/short positions or liquidations. The notional threshold eases down over time: $10 million and up, then $1 million and up, then $100,000 and up. Print colors indicate only this arcade size tier.

BTC, ETH, or SOL spot markets are discovered from Hyperliquid's public spot metadata (stablecoin-quoted market preferred); spot balances are never requested. If the matching spot market or API feed is unavailable, the UI says so instead of fabricating activity.

## Numeric levels

Daily high/open/low and latest weekend high/open/low are derived from Hyperliquid perpetual daily candles in UTC. Price labels include the full level name and numeric USD value, e.g. `Daily High @ $47,300`.

Open `index.html` or deploy with GitHub Pages. Watching an account is read-only; there are no wallet connections, signatures, or orders.
