# bckfv Terminal

**[Open the live terminal](https://bckfv49.github.io/polymarket-dashboard/)** · [Explore sample data](https://bckfv49.github.io/polymarket-dashboard/?sample=1) · Built by [bckfv](https://github.com/bckfv49)

A read-only workspace for following prediction markets. Track probability moves, inspect real-time order book depth and slippage, monitor whale trade flow, and profile top Polymarket wallets.

![bckfv Terminal showing a market chart, signal rail and market screener](docs/overview.png)

## Try it in a minute

1. Choose a contract in **Top movers**, switch the right rail to **Surge** for unusual 24-hour volume spikes, or open **Events** to inspect multi-outcome probability sums.
2. Switch between **24H**, **7D**, and **30D** history, toggle odds between **%**, **¢**, **Decimal**, and **American**, or press **⌘K / Ctrl+K** for instant navigation and wallet lookup.
3. Open any contract to inspect the live cumulative depth chart, run the **Slippage simulator**, review top **Holders & Open Interest**, or size a view with the **Kelly / EV Calculator**.
4. Switch to **Flow** for large trades or **Traders** to search by username or `0x…` address. Open a profile to inspect positions, deposits, withdrawals, PnL and Polygon cash balances, and star it to keep the wallet in your watchlist.
5. In **Fees & Rewards**, hover or tap a bar to see that UTC day's fees. With the chart focused, use the arrow keys to step through days or **Home** and **End** to jump to either end. The period selector changes the chart. The tables and CSV exports cover the loaded history and respect the selected payout or transfer filter.

## Run locally

With Docker Compose, run `docker compose up --build` from the repository root. Open [localhost:3000](http://localhost:3000). Public data requires no API key or wallet.

For a repeatable demo, open [the dated sample](http://localhost:3000/?sample=1). This mode reads recorded prices from the repository and hides live order books, whale flow, leaderboards and catalog search. Market thumbnails still load from Polymarket when available. If live market quotes fail outside demo mode, **Flow** and **Traders** continue to use their own feeds.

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

- Use the command button in the header or press **⌘K / Ctrl+K** to open the command palette, jump to any market, apply screener presets, search all of Polymarket, or paste any `0x…` wallet address to inspect live positions.
- Press `/` to focus the current search box. On **Markets**, press **Enter** to search the wider Polymarket catalog. Use `j`/`k`, `Enter`, and `s` to navigate, open, and star the focused row.
- Press `1`–`5` to switch tabs. To type without triggering these keys, choose **Turn off single-key shortcuts** in the command palette.
- The URL keeps the tab, search, filters, sorting, chart period, charted market with its comparison and open wallet, so a reload or a shared link shows the same view. **Back** closes the top dialog first, then returns to the previous tab.
- Click the empty search box in **Traders** to revisit the last five profiles you opened through that box. This list stays in your browser. Select **Clear** to remove it.
- Use quick screener views (**Volume surge**, **Contested 35–65%**, **Tight spread ≤1¢**, **Closing ≤7d**, **Multi-outcome**) or click a category under the 24h sector volume bar to focus on it.
- Open a table row to inspect the live WebSocket-streamed **Order book** (cumulative depth curve + VWAP slippage simulator), **Trades**, **Holders** (with open interest and clickable wallets), **Calculator** (Edge, EV and Quarter/Half/Full Kelly sizing, with the source and age of the bid and ask it uses), **Prices**, **Rules**, and **Related** sibling contracts.
- The line under the price names its source and age: WebSocket midpoint, last trade, snapshot or sample. It turns red when the quote stops updating.
- Use **Compare** to plot a second market and read the gap in percentage points over the period both cover.
- Set several probability alerts per market with the bell icon and choose the direction, **≥** or **≤**. An open market is checked against its live price, the rest against each overview refresh. Alerts run while the terminal is open. System notifications are optional.
- Star contracts and wallets to keep them in your local **Watchlist**. It holds up to 200 wallets. In **Flow**, **Tracked** narrows the tape to your wallets.
- Open a market from **Flow** or a wallet position without leaving the terminal. The polymarket.com link stays beside it.
- Export filtered markets or price histories as CSV. Each watchlist row carries its own quote time and status.

![Market detail with depth curve, slippage simulator and order book](docs/detail.png)

### Landscape

Drag the plot or use the arrow keys to rotate it. **Page Up** and **Page Down** step through contracts by volume, and **Enter** opens the selected one. Switch dot coloring between **Prob**, **Move**, and **Sector**. Volume and liquidity use logarithmic scales, while height represents days to close. Rank contracts by **Volume leaders**, **Conviction**, or **Velocity**.

![Market landscape with volume leaders](docs/landscape.png)

## Reading the numbers

The overview combines the top 200 markets by 24-hour volume with the top 100 by lifetime volume, deduplicated by market ID. The default screen keeps contracts between 2% and 98% with at least $100,000 in total volume. Use **Filters → Clear limits → Apply filters** to see the full selection. Summary values describe the current selection.

Prices refer to the first outcome returned by Polymarket. A price of $0.62 corresponds to 62% (`1.61x` in decimal odds, `−163` in American odds). A move from 62% to 65% is **+3 percentage points**. Volume velocity compares 24-hour turnover against the 7-day daily average. All timestamps use UTC.

The fee chart uses changes in cumulative fees paid after refunds. A midnight snapshot closes the preceding UTC day. When a closing snapshot is missing, the ledger and CSV show the full interval. The daily chart and peak calculation exclude grouped intervals. A dash in a 7-day or 30-day total means a missing boundary prevents an exact calculation. The audit compares the sum of the loaded intervals with the separate all-time total to the cent. The feeds can update at different times.

Wallet profiles list up to 100 open and 150 recent closed or redeemable positions. A **+** beside the count means more positions exist. Closed and redeemable positions load separately, so the list keeps the period both cover. Win rate and profit factor use the displayed sample and stay hidden when its period is unknown. **Data coverage** shows that period, the number of decided and neutral positions, and whether the history is complete. The edge score needs at least 10 decided positions, and small samples pull it toward the middle. When the open list is incomplete, the terminal requests the portfolio value separately. Account equity also requires a cash balance. The activity feed loads up to 3,000 transfers and 2,000 payouts. The profile flags incomplete histories and omits cash-on-cash ROI and the running net if transfers are truncated or unreadable. A metric missing from the feed shows as a dash, not zero.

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
| Top twenty bid and ask levels + live ticks | CLOB REST & WS | Fresh snapshot / live |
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
npx playwright install chromium firefox webkit
npm run test:browser
npm run build:static
npm run test:static
```

The browser suite uses recorded data and local API fixtures. It covers navigation, keyboard and touch input, filters, charts, exports, and recovery after failed requests. The axe-core checks scan the five main views, the fee ledger, the command palette, and the phone layouts of the main dialogs in both themes. GitHub Actions runs the browser tests in Chromium. Run `npm run test:static` locally to check the GitHub Pages project path in Chromium, Firefox and WebKit.

## License

[MIT](LICENSE). Independent project using [Polymarket's public APIs](https://docs.polymarket.com/). Market data and thumbnails belong to their respective providers.
