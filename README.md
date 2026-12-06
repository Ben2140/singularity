# Wickbreaker — Liquidation Run

A mobile-friendly arcade game for Telegram Mini Apps and GitHub Pages. Choose a bull or bear bias, collect the other side's liquidation tokens, and dodge liquidation waves while daily and weekend levels frame the arena.

## Run it

Open `index.html` in a modern browser or publish the repository with GitHub Pages. No build step, wallet connection, or account is required. The game reads public market prices, trades, open interest, and daily candles from Hyperliquid; API or network availability can vary. The game remains playable if market data is unavailable.

## Data and gameplay

- BTC, ETH, and SOL live mark prices use Hyperliquid's public `allMids` WebSocket subscription.
- The live tape subscribes to public trades and totals their buy-initiated and sell-initiated notional over the previous 60 seconds. This is aggressive trade flow, **not** a count of open long/short positions: a trade can open, add to, reduce, or close a position.
- Current open interest comes from Hyperliquid's public `metaAndAssetCtxs` snapshot and is refreshed periodically. It is total outstanding contracts, not a long-vs-short split.
- Hyperliquid's public market feed does not expose a global real-time aggregate of all users' long/short positions. Individual positions require a wallet address and the user-state endpoint; this app does not collect addresses or track wallets.
- Daily high/open/low and the most recent UTC Saturday–Sunday high/open/low are derived from Hyperliquid daily candles.
- Arcade liquidation waves and score tokens are simulations, not a feed of actual liquidation events. The bull/bear characters open their mouths when they collect a token.
- No orders are placed and the app never connects to a wallet. Practice only; not financial advice.

## Controls

Select Bull or Bear, then start a run. Move with ↑/↓ or W/S, touch-drag in the arena, or use the on-screen arrows. Bulls collect short-liquidation tokens and avoid long-liquidation waves; bears do the reverse.
