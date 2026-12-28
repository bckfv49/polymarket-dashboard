# bckfv Terminal

**[Open the live terminal](https://bckfv49.github.io/polymarket-dashboard/)** · [Explore sample data](https://bckfv49.github.io/polymarket-dashboard/?sample=1) · Built by [bckfv](https://github.com/bckfv49)

A read-only workspace for following prediction markets. Track probability moves, inspect real-time order book depth and slippage, monitor whale trade flow, and profile top Polymarket wallets.

![bckfv Terminal showing a market chart, signal rail and market screener](docs/overview.png)

## Try it in a minute

1. Choose a contract in **Top movers**, switch the right rail to **Surge** for unusual 24-hour volume spikes, or open **Events** to inspect multi-outcome probability sums.
2. Switch between **24H**, **7D**, and **30D** history, toggle odds between **%**, **¢**, **Decimal**, and **American**, or press **⌘K / Ctrl+K** for instant navigation and wallet lookup.
3. Open any contract to inspect the live cumulative depth chart, run the **Slippage simulator**, review top **Holders & Open Interest**, or size a view with the **Kelly / EV Calculator**.
4. Switch to **Flow** for the live whale tape or **Traders** to search any trader by username or `0x…` address, browse sector leaderboards and **Biggest wins**, and open full trader dossiers with all-time deposit/withdrawal ledgers, PnL attribution, live Polygon cash balances, and Edge Scores.

## Run locally

With Docker Compose, run `docker compose up --build` from the repository root. Open [localhost:3000](http://localhost:3000). Public data requires no API key or wallet.

For a repeatable demo, open [the dated sample](http://localhost:3000/?sample=1). This mode reads recorded prices from the repository and hides live order books, whale flow, leaderboards and catalog search. Market thumbnails still load from Polymarket when available.

### From source

Use Python 3.11+ and Node.js 24.

```sh
git clone https://github.com/bckfv49/polymarket-dashboard.git
cd polymarket-dashboard
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
npm ci
npm run build
python -m uvicorn app:app --port 3000
```

On Windows, activate the environment with `.venv\Scripts\Activate.ps1`. For frontend development run the API on port 8765 and `npm run dev` in a second terminal. Vite proxies `/api` to that port.

## Explore the terminal

- Press **⌘K / Ctrl+K** to open the command palette, jump to any market, apply screener presets, or paste any `0x…` wallet address to inspect live positions.
- Press `/` to filter by question, category, event or outcome. Press **Enter** to search the wider Polymarket catalog. Use `j`/`k`, `Enter`, and `s` to navigate, open, and star rows from the keyboard; `1`–`5` switch tabs.
- Use quick screener views (**Volume surge**, **Contested 35–65%**, **Tight spread ≤1¢**, **Closing ≤7d**, **Multi-outcome**) or click any segment in the 24h sector volume bar to focus on one category.
- Open a table row to inspect the live WebSocket-streamed **Order book** (cumulative depth curve + VWAP slippage simulator), **Trades**, **Holders** (with open interest and clickable wallets), **Calculator** (Edge, EV and Quarter/Half/Full Kelly sizing), **Prices**, **Rules**, and **Related** sibling contracts.
- Set probability alerts via the bell icon, star contracts to your local **Watchlist**, and export filtered markets or price histories as CSV.

![Market detail with depth curve, slippage simulator and order book](docs/detail.png)

### Landscape

Drag the plot or use the arrow keys to rotate it. Switch dot coloring between **Prob**, **Move**, and **Sector**. Volume and liquidity use logarithmic scales, while height represents days to close. Rank contracts by **Volume leaders**, **Conviction**, or **Velocity**.

![Market landscape with volume leaders](docs/landscape.png)

## Reading the numbers

The overview combines the top 200 markets by 24-hour volume with the top 100 by lifetime volume, deduplicated by market ID. The default screen keeps contracts between 2% and 98% with at least $100,000 in total volume. Use **Filters → Clear limits → Apply filters** to see the full selection. Summary values describe the current selection.

Prices refer to the first outcome returned by Polymarket. A price of $0.62 implies a 62% probability (`3.16x` at 31.6%, `+216` in American odds). A move from 62% to 65% is **+3 percentage points**. Volume velocity compares 24-hour turnover against the 7-day daily average. All timestamps use UTC.

## Architecture

React and TypeScript render the interface and SVG visualizations. TanStack Query manages requests, while live quotes stream over Polymarket's public CLOB WebSocket (`wss://ws-subscriptions-clob.polymarket.com/ws/market`). The same interface supports three deployment options:

- **GitHub Pages** · The live terminal queries Polymarket directly from the browser. Run `npm run build:static` and publish the contents of `static-dist/polymarket-dashboard/` at the root of the `gh-pages` branch with a `.nojekyll` file. Relative asset paths also support other static hosts.
- **FastAPI** · The local server serves the production build and provides [JSON endpoints](http://localhost:3000/docs).
- **Cloudflare Workers** · `npm run build:worker` packages assets, sample data and the HTTP adapter into `site-dist/server/index.js`.

The Python client is also usable on its own via `python fetch_markets.py` and `python probe_history.py`.

| Feed | Public source | Cache lifetime |
| --- | --- | --- |
| Markets, search, 1h/24h/7d changes & 7d volume | Gamma | 2 minutes |
| Intraday history at five-minute resolution | Data API v2 | 1 minute |
| Monthly history at hourly resolution | Data API v2 | 5 minutes |
| Top twenty bid and ask levels + live ticks | CLOB REST & WS | 10 seconds / live |
| Recent trades & global whale flow | Data API v2 | 15 seconds |
| Market holders & open interest | Data API v2 | 1 minute |
| Trader leaderboard | Data API v2 | 2 minutes |
| Wallet open positions | Data API v2 | 30 seconds |

## Checks

```sh
pip install -r requirements-dev.txt
ruff check .
ruff format --check .
python -m pytest -q
npm test
npm run build:worker
node --check site-dist/server/index.js
npx playwright install chromium
npm run test:browser
npm run build:static
TEST_STATIC=1 npm run test:browser -- static.spec.ts
```

## License

[MIT](LICENSE). Independent project using [Polymarket's public APIs](https://docs.polymarket.com/). Market data and thumbnails belong to their respective providers.
