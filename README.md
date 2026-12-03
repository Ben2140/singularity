# Liquidation Escape (Simulation)

A mobile-friendly, simulation-only market survival arcade game designed for GitHub Pages and future Telegram Mini App testing.

## Play

Open `index.html` in a browser, or serve this directory with any static web server. The game has no build step or runtime dependencies. Tap one of the three lane buttons to move; keyboard controls `1`, `2`, `3`, and the left/right arrows are also supported.

- Dodge fictional liquidation waves by moving out of their lane before impact.
- Catch gold whale-opening signals during calm periods for points and a shield.
- Survive for up to 60 seconds. Each run is generated locally in the browser.

## Data and safety

This version uses **simulated events only**. It does not connect to Hyperliquid, fetch market data, connect a wallet, or place trades. Whale signals, liquidation sizes, and directions are fictional game events, not trading advice or predictions.

## Next stages

1. Test the simulation on mobile and desktop; tune event pacing and controls.
2. Add a clearly separated, read-only real-time data adapter only after the simulation is validated. Keep the simulation available as a fallback and label the data source and event timestamps.
3. Test in Telegram's Mini App environment, then configure the Telegram bot and deployment flow. No live trading or wallet signing is part of the planned game integration.

GitHub Pages can serve the static files directly from the repository root.
