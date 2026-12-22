# bckfv Terminal

**[Open the live terminal](https://bckfv49.github.io/polymarket-dashboard/)** · [Explore sample data](https://bckfv49.github.io/polymarket-dashboard/?sample=1) · Built by [bckfv](https://github.com/bckfv49)

A read-only workspace for following prediction markets. Find the contracts moving today, compare their probability histories, and check how much liquidity sits behind a quote.

![bckfv Terminal showing a Bitcoin market, daily movers and the market screener](docs/overview.png)

## Try it in a minute

1. Choose a contract in **Top movers**. Check the best bid, best ask and spread below the chart.
2. Switch to **24H** for five-minute observations. Use **Compare** to plot a second contract on the same timeline.
3. Click the bell next to the title to set a probability alert. Targets are checked when the active tab refreshes live quotes. Alerts stay on this device and do not run in the background.

## Run locally

With Docker Compose, run `docker compose up --build` from the repository root. Open [localhost:3000](http://localhost:3000). Public data requires no API key or wallet.

For a repeatable demo, open [the dated sample](http://localhost:3000/?sample=1). This mode reads recorded prices from the repository and hides the live book, trades and catalog search. Market thumbnails still load from Polymarket when available.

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

- Press `/` to filter by question, category or outcome. Press **Enter** to search the wider Polymarket catalog. **Esc** clears the local search or closes the active dialog.
- Limit the selection by traded volume, available liquidity, probability and closing horizon. Check **Use these filters on startup** to save those limits in this browser.
- Select a mover or use the chart title to switch contracts. Use the arrow keys to inspect observations on the chart.
- Open a table row to inspect the order book, recent trades, price observations and resolution rules. **Related** links to other loaded contracts for that event. Copy the market URL to share a direct link.
- Star a contract to keep it on this browser's watchlist. Export the entire filtered selection or one contract's price history as CSV.

![Market detail with hourly history, period statistics and both sides of the order book](docs/detail.png)

### Landscape

Drag the plot or use the arrow keys to rotate it. Volume and liquidity use logarithmic scales. Height represents time to close and brighter dots indicate greater first-outcome probability. Select a dot to inspect the contract. **Conviction** ranks contracts by absolute distance from 50%.

![Market landscape with volume leaders](docs/landscape.png)

## Reading the numbers

The overview combines the top 200 markets by 24-hour volume with the top 100 by lifetime volume, deduplicated by market ID. The default screen keeps contracts between 2% and 98% with at least $100,000 in total volume. Use **Filters → Clear limits → Apply filters** to see the full selection. Summary values describe the current selection.

Prices refer to the first outcome returned by Polymarket. That might be Yes, a team name or Over. A price of $0.62 implies a 62% probability. A move to $0.65 is **+3 percentage points**. A dash means no change figure was supplied. Each mover represents a different event.

The initial chart favors contracts between 15% and 85%, ranked by total volume times the absolute one-day move. The large quote comes from Gamma. The endpoint label on the chart shows the latest recorded history observation, which can differ from the quote. All timestamps use UTC.

## Architecture

React and TypeScript render the interface and SVG charts. TanStack Query manages browser requests. The same interface supports three deployment options.

- **GitHub Pages** · The live terminal queries Polymarket directly from the browser. Run `npm run build:static` and publish the contents of `static-dist/polymarket-dashboard/` at the root of the `gh-pages` branch with a `.nojekyll` file. Relative asset paths also support other static hosts. The sample loads on demand.
- **FastAPI** · The local server serves the production build and provides [JSON endpoints](http://localhost:3000/docs).
- **Cloudflare Workers** · `npm run build:worker` packages assets, sample data and the HTTP adapter into `site-dist/server/index.js`.

The Python client is also usable on its own via `python fetch_markets.py` and `python probe_history.py`.

| Feed | Public source | Cache lifetime |
| --- | --- | --- |
| Markets, search, daily and weekly changes | Gamma | 2 minutes |
| Intraday history at five-minute resolution | Data API v2 | 1 minute |
| Monthly history at hourly resolution | Data API v2 | 5 minutes |
| Top ten bid and ask levels | CLOB | 10 seconds |
| Recent trades | Data API v2 | 15 seconds |

The book and trade tabs poll every 15 seconds while visible. The table fetches sparklines near the viewport. The browser and Worker builds share a data adapter that caches responses in memory. FastAPI coalesces simultaneous requests for the same key. If Gamma fails, the overview keeps the last successful snapshot or loads the dated sample on a cold start. A notice identifies the source and timestamp. Run `python snapshot.py` to refresh the sample from public data.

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

The standard browser tests use the recorded sample and mocked API responses. They cover keyboard navigation, filters, alerts, CSV downloads, watchlist persistence, comparisons, catalog search and narrow screens. Static builds also test links under a project path and fallback during an outage. To refresh screenshots, set `TEST_URL` to the release URL including the trailing slash and `LIVE_SCREENSHOTS` to an output directory, then run `npm run test:browser -- screens.spec.ts`.

## License

[MIT](LICENSE). Independent project using [Polymarket's public APIs](https://docs.polymarket.com/). Market data and thumbnails belong to their respective providers.
