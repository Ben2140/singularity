# Wickbreaker — Liquidation Run

A mobile-friendly arcade game for Telegram Mini Apps and GitHub Pages. Choose a bull or bear bias, collect the other side's liquidation tokens, and dodge liquidation waves while daily and weekend levels frame the arena.

## Run it

Open `index.html` in a modern browser or publish the repository with GitHub Pages. No build step, wallet connection, or account is required. The game reads public market prices and daily candles from Hyperliquid; WebSocket or candle availability depends on your network and the service. It can still be played if market data is unavailable.

## Data and gameplay

- BTC, ETH, and SOL live mark prices use Hyperliquid's public `allMids` WebSocket subscription.
- Daily high/open/low and the most recent UTC Saturday–Sunday high/open/low are derived from Hyperliquid daily candles. Levels refresh every five minutes.
- The in-game liquidation waves and score tokens are **arcade simulations**, not a feed of actual Hyperliquid liquidation events. Daily and weekend levels are visual context only, not trading signals.
- No orders are placed and the app never connects to a wallet. This is a practice game, not financial advice.

## Controls

Select Bull or Bear, then start a run. Move with ↑/↓ or W/S, touch-drag in the arena, or use the on-screen arrows. Bulls collect short-liquidation tokens and avoid long-liquidation waves; bears do the reverse.
