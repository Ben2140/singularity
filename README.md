# Wickbreaker — Live Market Run

A mobile-friendly Hyperliquid market arcade for Telegram Mini Apps and GitHub Pages. Choose the bull or bear character and guide its Pac-Man-inspired chomping mouth through real trade prints as they arrive.

## Live data

- BTC, ETH, and SOL mark prices and trade prints stream from Hyperliquid's public WebSocket API.
- Executed buy-initiated and sell-initiated prints appear as moving pellets and in the recent-trades tape. The character chomps when prints reach it; this is a visual arcade treatment of executions, not a signal that a position or liquidation was swallowed.
- Open interest is refreshed from public market context data. Daily and weekend levels are calculated from UTC daily candles, refreshed every five minutes.
- Public market trades do not reveal whether the trade opens, adds to, reduces, or closes a position. The public stream does not give a global aggregate long/short position split or a global liquidation event feed. Therefore, the app does not label these prints as positions or liquidations.

## Run it

Open `index.html` in a modern browser or publish with GitHub Pages. No build step, wallet connection, or account is required. Move with ↑/↓ or W/S, touch-drag the arena, or use the on-screen arrows. Network/API availability may vary.

No orders are placed. This is a market-data arcade, not financial advice.
