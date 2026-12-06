# Wickbreaker — Live Market Run

A mobile-friendly Hyperliquid market arcade for Telegram Mini Apps and GitHub Pages.

## What the game can show

- BTC, ETH, and SOL live prices and public trade executions using Hyperliquid WebSocket subscriptions, with a REST `recentTrades` poll as a fallback.
- Executions animate as arcade pellets and can be caught by the bull or bear. The character body is animal-shaped; only the mouth uses the Pac-Man-style chomping animation.
- Daily high/open/low and the most recent UTC weekend high/open/low come from public daily candles. When levels converge, their lines are grouped and emphasized and their labels are distributed across the chart instead of stacked.
- Open interest is refreshed from public market context data.

## Positions and liquidations

Hyperliquid's public API does **not** expose one global all-users position feed or liquidation tape. Trades are real public executions but do not disclose whether a position was opened, increased, reduced, or closed, and they are not proof of liquidation. Individual user state is address-specific. This app therefore does not fabricate global positions/liquidations; it clearly displays public trade flow as a proxy for arcade activity.

Open `index.html` in a modern browser or deploy with GitHub Pages. No build step, wallet connection, or account is required. No orders are placed; this is not financial advice.
