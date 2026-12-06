# Wickbreaker — Perp Position Run

A mobile-friendly Hyperliquid perpetual-market arcade for Telegram Mini Apps and GitHub Pages.

## Perpetual positions

- This app filters to Hyperliquid **perpetual** contracts (BTC, ETH, SOL); it does not read spot balances or spot markets.
- To see actual long/short positions, enter a public Hyperliquid account address. The app reads that address's public `clearinghouseState` and refreshes the selected perp position every five seconds. No wallet connection, signature, or transaction is involved.
- An account can hold a long or short in a given market; the UI displays side, size, and entry price. Position-size changes between polling snapshots create arcade indicators, but they are not labeled liquidations.
- Hyperliquid does not expose a global all-account positions or liquidations feed. This page cannot show market-wide long/short positions without an external indexed data provider; it does not fabricate that data.
- Open interest is market-wide outstanding perp contracts, not a directional long/short split.

## Key levels and controls

Daily high/open/low and the most recent UTC weekend high/open/low come from Hyperliquid perpetual daily candles. Each chart label includes its numeric price; nearly coincident levels get a thicker shared line and labels offset left/right. Move with ↑/↓ or W/S, touch-drag the arena, or use the on-screen arrows.

Open `index.html` in a modern browser or deploy with GitHub Pages. No build step is required. No orders are placed; this is not financial advice.
