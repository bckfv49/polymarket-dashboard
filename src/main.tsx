import { Alerts, useRules } from "./alerts";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQueries,
  useQuery,
} from "@tanstack/react-query";
import {
  CornerDownLeft,
  Box,
  ChartNoAxesCombined,
  ChartPie,
  ChartSpline,
  Layers,
  LayoutGrid,
  LucideProvider,
  Moon,
  RefreshCw,
  Search,
  Star,
  Sun,
  Waves,
  X,
} from "lucide-react";
import { get, marketQuery } from "./api";
import { Landscape } from "./Landscape";
import { MarketPanel, Movers } from "./MarketPanel";
import { Controls, MarketTable } from "./Table";
import { Close, Modal, Thumbnail } from "./ui";
import {
  clock,
  date,
  defaults,
  filterMarkets,
  focusMarket,
  median,
  money,
  pct,
  unlimited,
  type Market,
  type Overview,
} from "./market";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
const sampleMode = new URLSearchParams(location.search).get("sample") === "1";
const repo = "https://github.com/bckfv49/polymarket-dashboard";
const pages = ["Markets", "Landscape", "Watchlist"] as const;
const categories = [
  "Politics",
  "Crypto",
  "Sports",
  "Tech",
  "Economy",
  "Culture",
  "Other",
];

function Stats({ rows, watch }: { rows: Market[]; watch: boolean }) {
  const sum = (key: "volume" | "volume24h" | "liquidity") =>
    money(rows.reduce((total, row) => total + row[key], 0));
  const items = [
    {
      icon: Layers,
      name: watch ? "Watching" : "Active markets",
      value: rows.length,
    },
    { icon: ChartNoAxesCombined, name: "24h volume", value: sum("volume24h") },
    { icon: ChartSpline, name: "Total volume", value: sum("volume") },
    { icon: Waves, name: "Liquidity", value: sum("liquidity") },
    {
      icon: ChartPie,
      name: "Median probability",
      value: rows.length ? pct(median(rows)) : "—",
    },
  ];
  return (
    <dl className="stats" aria-label="Filtered market summary">
      {items.map(({ name, value, icon: Icon }) => (
        <div key={name}>
          <dt>
            <Icon />
            {name}
          </dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
function loadFilters() {
  try {
    const f = JSON.parse(localStorage.getItem("bckfv.filters") ?? "null");
    if (
      f &&
      [f.min, f.max, f.volume, f.days, f.liquidity].every(Number.isFinite) &&
      f.min >= 0 &&
      f.min <= f.max &&
      f.max <= 100
    )
      return f as typeof defaults;
  } catch {
    /* Storage is optional */
  }
  return defaults;
}
function savedList(): string[] {
  try {
    const values = JSON.parse(localStorage.getItem("watchlist") ?? "[]");
    return Array.isArray(values)
      ? values.filter((id) => typeof id === "string" && /^\d+$/.test(id))
      : [];
  } catch {
    return [];
  }
}

function Catalog({
  term,
  open,
  close,
}: {
  term: string;
  open: (m: Market) => void;
  close: () => void;
}) {
  const { data, isError, refetch } = useQuery({
    queryKey: ["catalog", term],
    queryFn: ({ signal }) =>
      get<Market[]>("/search?q=" + encodeURIComponent(term), signal),
    staleTime: 120000,
  });
  return (
    <Modal label="Search Polymarket" close={close}>
      <div className="dialog-heading">
        <h2>Search Polymarket</h2>
        <Close close={close} />
      </div>
      <p className="query-title">
        Active contracts for “{term}” · Sorted by 24h volume
      </p>
      <div className="picker-list">
        {data?.map((m) => (
          <button
            key={m.id}
            onClick={() => {
              client.setQueryData(["market", m.id], m);
              open(m);
            }}
          >
            <Thumbnail m={m} lazy />
            <span>{m.question}</span>
            <b>{pct(m.probability)}</b>
          </button>
        ))}
        {isError ? (
          <button onClick={() => refetch()}>Search failed · Retry</button>
        ) : !data ? (
          <p>Searching…</p>
        ) : !data.length ? (
          <p>No active contracts found</p>
        ) : null}
      </div>
    </Modal>
  );
}

function App() {
  const [light, setLight] = useState(() => {
    try {
      return localStorage.getItem("theme") === "light";
    } catch {
      return false;
    }
  });
  const alerts = useRules();
  const [watch, setWatch] = useState(savedList);
  const [storageError, setStorageError] = useState(false);
  const [page, setPage] = useState<(typeof pages)[number]>("Markets");
  const [text, setText] = useState("");
  const [catalog, setCatalog] = useState(false);
  const [category, setCategory] = useState("");
  const [filters, setFilters] = useState(loadFilters);
  const [chosen, setChosen] = useState("");
  const [detail, setDetail] = useState(location.hash.slice(1));
  const search = useRef<HTMLInputElement>(null);
  const isWatch = page === "Watchlist";
  const overview = useQuery({
    queryKey: ["overview", sampleMode],
    queryFn: ({ signal }) =>
      get<Overview>(sampleMode ? "?sample=true" : "", signal),
    refetchInterval: sampleMode ? false : 120000,
  });
  const data = overview.data;
  const sample = data?.source === "sample";
  const canSearch = !sample && text.trim().length >= 2;
  const all = data?.markets ?? [];
  const detailId = /^\d{1,20}$/.test(detail) ? detail : "";
  const missing = [
    ...new Set([
      ...(isWatch ? watch : []),
      ...alerts.rules.filter((r) => !r.hit).map((r) => r.id),
      detailId,
    ]),
  ].filter((id) => id && data && !sample && !all.some((m) => m.id === id));
  const extra = useQueries({ queries: missing.map(marketQuery) });
  const available = all.concat(
    extra.flatMap((result) => (result.data ? [result.data] : [])),
  );
  const quotes = all.concat(
    extra.flatMap((result) =>
      result.data && !result.isError && !result.isStale ? [result.data] : [],
    ),
  );
  const source = isWatch ? available.filter((m) => watch.includes(m.id)) : all;
  const rows = filterMarkets(source, filters, text, category, data?.timestamp);
  const market = rows.find((m) => m.id === chosen) ?? focusMarket(rows);
  const active = available.find((m) => m.id === detailId);
  const busy = extra.some((q) => q.isPending);
  const stale = overview.isError || data?.source === "cached";
  const emptyList = isWatch && !watch.length;

  useEffect(() => {
    document.documentElement.dataset.theme = light ? "light" : "dark";
    try {
      localStorage.setItem("theme", light ? "light" : "dark");
    } catch {
      /* Keep the theme in memory. */
    }
  }, [light]);
  useEffect(() => {
    function sync() {
      setDetail(location.hash.slice(1));
    }
    function shortcut(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (
        e.key === "/" &&
        document.activeElement !== search.current &&
        !e.ctrlKey &&
        !e.metaKey
      ) {
        e.preventDefault();
        search.current?.focus();
      }
      if (e.key === "Escape") {
        setText("");
        search.current?.blur();
      }
    }
    window.addEventListener("hashchange", sync);
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("keydown", shortcut);
    };
  }, []);

  function toggle(id: string) {
    const next = watch.includes(id)
      ? watch.filter((v) => v !== id)
      : [...watch, id];
    setWatch(next);
    try {
      localStorage.setItem("watchlist", JSON.stringify(next));
    } catch {
      setStorageError(true);
    }
  }
  function reset() {
    setText("");
    setCategory("");
    setFilters(unlimited);
  }
  function navigate(next: typeof page) {
    if ((next === "Watchlist") !== isWatch) {
      reset();
      if (isWatch) setFilters(loadFilters());
    }
    setPage(next);
    window.scrollTo(0, 0);
  }
  function open(m: Market) {
    location.hash = m.id;
  }
  function choose(m: Market) {
    setChosen(m.id);
    if (window.innerWidth <= 940)
      document
        .querySelector(".market-panel")
        ?.scrollIntoView({ block: "start" });
  }
  function close() {
    history.replaceState(null, "", location.pathname + location.search);
    setDetail("");
  }
  const themeLabel = light ? "Use dark theme" : "Use light theme";
  return (
    <>
      <header>
        <div className="wrap header-inner">
          <button
            className="brand"
            aria-label="bckfv Terminal"
            onClick={() => {
              navigate("Markets");
              setChosen("");
              setText("");
              setCategory("");
              setFilters(defaults);
            }}
          >
            <img src={import.meta.env.BASE_URL + "mark.svg"} alt="" />
            bckfv<span>Terminal</span>
          </button>
          <nav>
            {pages.map((name, i) => {
              const Icon = [LayoutGrid, Box, Star][i];
              return (
                <button
                  key={name}
                  onClick={() => navigate(name)}
                  aria-current={page === name ? "page" : undefined}
                >
                  <Icon />
                  {name}
                  {name === "Watchlist" && watch.length > 0 && (
                    <span>{watch.length}</span>
                  )}
                </button>
              );
            })}
          </nav>
          <div className="header-tools">
            <div
              className="feed"
              title={
                data
                  ? "Snapshot at " +
                    date(data.timestamp, true) +
                    " " +
                    clock(data.timestamp) +
                    " UTC"
                  : ""
              }
            >
              <span className={data && !sample && !stale ? "online" : ""} />
              {!data
                ? "Connecting"
                : sample
                  ? "Sample"
                  : stale
                    ? "Cached"
                    : "Live"}
              {data && (
                <time>
                  {sample
                    ? date(data.timestamp)
                    : clock(data.timestamp).slice(0, 5) + " UTC"}
                </time>
              )}
            </div>
            <button
              className="icon"
              aria-label="Refresh data"
              title="Refresh data"
              disabled={overview.isFetching}
              onClick={() => client.invalidateQueries({ type: "active" })}
            >
              <RefreshCw className={overview.isFetching ? "spin" : ""} />
            </button>
            <span className="divider" />
            <Alerts
              store={alerts}
              markets={quotes}
              enabled={!!data && !sample && !stale}
              open={(id) => {
                location.hash = id;
              }}
            />
            <button
              className="icon"
              title={themeLabel}
              aria-label={themeLabel}
              onClick={() => setLight(!light)}
            >
              {light ? <Moon /> : <Sun />}
            </button>
            <a
              className="icon github"
              href={repo}
              target="_blank"
              rel="noreferrer"
              aria-label="View on GitHub"
              title="View on GitHub"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .7a11.6 11.6 0 0 0-3.66 22.61c.58.1.79-.25.79-.56v-2.16c-3.23.7-3.91-1.37-3.91-1.37-.52-1.34-1.29-1.69-1.29-1.69-1.05-.72.08-.71.08-.71 1.17.08 1.78 1.19 1.78 1.19 1.04 1.78 2.73 1.27 3.4.97.1-.75.41-1.27.74-1.56-2.58-.29-5.29-1.29-5.29-5.73 0-1.27.45-2.3 1.19-3.11-.12-.29-.52-1.47.11-3.07 0 0 .98-.31 3.19 1.19a11 11 0 0 1 5.81 0c2.21-1.5 3.18-1.19 3.18-1.19.64 1.6.24 2.78.12 3.07.74.81 1.19 1.84 1.19 3.11 0 4.45-2.72 5.43-5.3 5.72.42.36.79 1.07.79 2.15v3.19c0 .31.21.67.8.56A11.6 11.6 0 0 0 12 .7Z" />
              </svg>
            </a>
          </div>
        </div>
      </header>
      <main className="wrap">
        <h1 className="sr-only">bckfv Terminal · {page}</h1>
        {!data ? (
          <div className="empty big" role="status">
            {overview.isPending ? (
              "Loading markets…"
            ) : (
              <>
                <h2>Unable to load markets</h2>
                <button className="control" onClick={() => overview.refetch()}>
                  Try again
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            {(sample || stale) && (
              <div className="notice" role="status">
                {sample ? "Sample data" : "Last available quotes"} from{" "}
                {date(data.timestamp, true)} at {clock(data.timestamp)} UTC ·{" "}
                {sampleMode ? (
                  <a href={import.meta.env.BASE_URL}>Return to live feed</a>
                ) : (
                  "Live feed unavailable"
                )}
              </div>
            )}
            {data.partial && (
              <div className="notice">
                Some ranking feeds are unavailable. Totals reflect the loaded
                markets.
              </div>
            )}
            {storageError && (
              <p>
                Browser storage unavailable. Your watchlist will reset on
                reload.
              </p>
            )}
            {isWatch && !sample && watch.length > source.length && !busy && (
              <div className="notice">
                {watch.length - source.length} saved markets are closed or
                unavailable{" "}
                <button
                  onClick={() => {
                    const ids = source.map((m) => m.id);
                    setWatch(ids);
                    try {
                      localStorage.setItem("watchlist", JSON.stringify(ids));
                    } catch {
                      setStorageError(true);
                    }
                  }}
                >
                  Remove unavailable
                </button>
              </div>
            )}
            {!emptyList && <Stats rows={rows} watch={isWatch} />}
            {market &&
              (page === "Landscape" ? (
                <Landscape rows={rows} timestamp={data.timestamp} open={open} />
              ) : (
                <div className="split">
                  <MarketPanel
                    alerts={alerts}
                    market={market}
                    rows={rows}
                    sample={sample}
                    saved={watch.includes(market.id)}
                    toggle={() => toggle(market.id)}
                    choose={choose}
                    open={() => open(market)}
                  />
                  <Movers rows={rows} choose={choose} selected={market.id} />
                </div>
              ))}
            {!emptyList && (
              <div className="toolbar">
                <div className="search">
                  <Search />
                  <input
                    aria-label="Search markets"
                    placeholder="Search markets"
                    maxLength={80}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        canSearch &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        setCatalog(true);
                      }
                    }}
                    value={text}
                    ref={search}
                    onChange={(e) => setText(e.target.value)}
                  />
                  {canSearch && (
                    <button
                      className="catalog"
                      title="Search all of Polymarket (Enter)"
                      aria-label="Search all of Polymarket"
                      onClick={() => setCatalog(true)}
                    >
                      <CornerDownLeft />
                    </button>
                  )}
                  {text ? (
                    <button
                      aria-label="Clear search"
                      onClick={() => {
                        setText("");
                        search.current?.focus();
                      }}
                    >
                      <X />
                    </button>
                  ) : (
                    <kbd>/</kbd>
                  )}
                </div>
                <Controls
                  category={category}
                  categories={categories.filter(
                    (c) =>
                      c === category || source.some((m) => m.category === c),
                  )}
                  select={setCategory}
                  filters={filters}
                  apply={setFilters}
                  rows={rows}
                  timestamp={data.timestamp}
                />
              </div>
            )}
            {rows.length ? (
              <MarketTable
                scope={JSON.stringify([page, category, filters, text])}
                timestamp={data.timestamp}
                rows={rows}
                sample={sample}
                watch={watch}
                toggle={toggle}
                open={open}
              />
            ) : (
              <div className="empty big" role="status">
                {busy ? (
                  "Loading saved markets…"
                ) : emptyList ? (
                  <>
                    <Star />
                    <h2>Your watchlist is empty</h2>
                    <p>Star a market to follow it here on this device.</p>
                    <button
                      className="control"
                      onClick={() => navigate("Markets")}
                    >
                      Browse markets
                    </button>
                  </>
                ) : (
                  <>
                    <h2>No matches</h2>
                    {canSearch && (
                      <button
                        className="control primary"
                        onClick={() => setCatalog(true)}
                      >
                        Search all of Polymarket
                      </button>
                    )}
                    <button className="control" onClick={reset}>
                      Clear search and filters
                    </button>
                  </>
                )}
              </div>
            )}
            {catalog && (
              <Catalog
                term={text.trim()}
                close={() => setCatalog(false)}
                open={(m) => {
                  setCatalog(false);
                  setText("");
                  open(m);
                }}
              />
            )}
            {detailId && (
              <Modal wide label="Market details" close={close}>
                {active ? (
                  <MarketPanel
                    alerts={alerts}
                    key={active.id}
                    market={active}
                    rows={available}
                    sample={sample}
                    saved={watch.includes(active.id)}
                    toggle={() => toggle(active.id)}
                    choose={open}
                    close={close}
                  />
                ) : (
                  <div className="dialog-heading">
                    <h2>
                      {busy
                        ? "Loading market…"
                        : "Market closed or unavailable"}
                    </h2>
                    <Close close={close} />
                  </div>
                )}
              </Modal>
            )}
            <footer>
              <span>
                Built by{" "}
                <a
                  href="https://github.com/bckfv49"
                  target="_blank"
                  rel="noreferrer"
                >
                  bckfv
                </a>{" "}
                · Polymarket Gamma, Data API &amp; CLOB
              </span>
              <span>
                {rows.length} of {source.length} markets · All times UTC
              </span>
            </footer>
          </>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <LucideProvider size={18} strokeWidth={1.6}>
      <App />
    </LucideProvider>
  </QueryClientProvider>,
);
