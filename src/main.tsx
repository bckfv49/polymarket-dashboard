import { Alerts, useRules } from "./alerts";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import {
  QueryClient,
  QueryClientProvider,
  useQueries,
  useQuery,
} from "@tanstack/react-query";
import {
  Activity,
  Box,
  ChartNoAxesCombined,
  ChartPie,
  ChartSpline,
  Command,
  CornerDownLeft,
  Layers,
  LayoutGrid,
  LucideProvider,
  Moon,
  RefreshCw,
  Search,
  Star,
  Sun,
  Trophy,
  Waves,
  X,
} from "lucide-react";
import { get, marketQuery, MissingMarketError, useWalletProfile } from "./api";
import { MarketPanel, Movers } from "./MarketPanel";
import { Controls, exportMarketsCsv, MarketTable, PresetBar } from "./Table";
import { Close, liveFeedUrl, Modal, Thumbnail } from "./ui";
import { useRecentTraders } from "./recentTraders";
import {
  applyPreset,
  clock,
  date,
  defaults,
  filterMarkets,
  focusMarket,
  formatOdds,
  median,
  money,
  pct,
  spreadCents,
  unlimited,
  type Market,
  type OddsFormat,
  type Overview,
  type ScreenerPreset,
} from "./market";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
const loadFlow = () => import("./Flow");
const loadTraders = () => import("./Traders");
const loadLandscape = () => import("./Landscape");
const loadPalette = () => import("./CommandPalette");

function prefetchChunk(key: string, loader: () => Promise<unknown>) {
  void client.prefetchQuery({
    queryKey: ["chunk", key],
    queryFn: loader,
    staleTime: "static",
  });
}

function useStableArray<T>(items: T[]): T[] {
  const ref = useRef<T[]>(items);
  const prev = ref.current;
  if (
    prev.length === items.length &&
    prev.every((item, i) => item === items[i])
  ) {
    return prev;
  }
  ref.current = items;
  return items;
}

const sampleMode = new URLSearchParams(location.search).get("sample") === "1";
const repo = "https://github.com/bckfv49/polymarket-dashboard";
const pages = ["Markets", "Flow", "Traders", "Landscape", "Watchlist"] as const;
type Page = (typeof pages)[number];

function pageFromUrl(): Page {
  const tab = new URLSearchParams(location.search).get("tab")?.toLowerCase();
  return pages.find((name) => name.toLowerCase() === tab) ?? "Markets";
}

const categories = [
  "Politics",
  "Crypto",
  "Sports",
  "Tech",
  "Economy",
  "Culture",
  "Other",
];
const oddsOrder: OddsFormat[] = ["pct", "cents", "dec", "us"];
const oddsLabels: Record<OddsFormat, string> = {
  pct: "%",
  cents: "¢",
  dec: "Dec",
  us: "US",
};
const sectorColor: Record<string, string> = {
  Politics: "#1652f0",
  Crypto: "#d98a2b",
  Sports: "#2e86ab",
  Tech: "#5c6bc0",
  Economy: "#2e8b6e",
  Culture: "#c95b63",
  Other: "#8a96a8",
};

function Stats({
  rows,
  watch,
  category,
  onSelectCategory,
}: {
  rows: Market[];
  watch: boolean;
  category: string;
  onSelectCategory: (c: string) => void;
}) {
  const summary = useMemo(() => {
    let vol24 = 0;
    let volTotal = 0;
    let liq = 0;
    let up = 0;
    let down = 0;
    let contested = 0;
    const spreads: number[] = [];
    const bySector = new Map<string, number>();

    for (const r of rows) {
      vol24 += r.volume24h;
      volTotal += r.volume;
      liq += r.liquidity;
      if ((r.change24h ?? 0) > 0.0005) up += 1;
      else if ((r.change24h ?? 0) < -0.0005) down += 1;
      if (r.probability >= 0.35 && r.probability <= 0.65) contested += 1;
      const sp = spreadCents(r);
      if (sp !== null) spreads.push(sp);
      bySector.set(r.category, (bySector.get(r.category) ?? 0) + r.volume24h);
    }

    const avgSpread = spreads.length
      ? (spreads.reduce((a, b) => a + b, 0) / spreads.length).toFixed(1) + "¢"
      : null;
    const sectors = [...bySector.entries()]
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1]);
    return {
      vol24,
      volTotal,
      liq,
      up,
      down,
      contested,
      avgSpread,
      med: rows.length ? pct(median(rows)) : "—",
      sectors,
    };
  }, [rows]);

  const items = [
    {
      icon: Layers,
      name: watch ? "Watching" : "Active markets",
      value: rows.length,
      sub: rows.length ? `${summary.up} up · ${summary.down} down` : "—",
    },
    {
      icon: ChartNoAxesCombined,
      name: "24h volume",
      value: money(summary.vol24),
      sub: summary.sectors[0]
        ? `${summary.sectors[0][0]} leads`
        : "Across selection",
    },
    {
      icon: ChartSpline,
      name: "Total volume",
      value: money(summary.volTotal),
      sub:
        summary.volTotal > 0
          ? `${((summary.vol24 / summary.volTotal) * 100).toFixed(1)}% in 24h`
          : "Lifetime turnover",
    },
    {
      icon: Waves,
      name: "Liquidity",
      value: money(summary.liq),
      sub: summary.avgSpread
        ? `Avg spread ${summary.avgSpread}`
        : "Order book depth",
    },
    {
      icon: ChartPie,
      name: "Median probability",
      value: summary.med,
      sub: `${summary.contested} contested (35–65%)`,
    },
  ];

  return (
    <div className="ledger-wrap">
      <dl className="stats" aria-label="Filtered market summary">
        {items.map(({ name, value, sub, icon: Icon }) => (
          <div key={name}>
            <dt>
              <Icon />
              {name}
            </dt>
            <dd>{value}</dd>
            <dd className="stat-note">{sub}</dd>
          </div>
        ))}
      </dl>
      {summary.vol24 > 0 && summary.sectors.length > 1 && (
        <div className="sector-strip" aria-label="24h volume share by category">
          <div className="sector-bar">
            {summary.sectors.map(([name, vol]) => (
              <button
                key={name}
                className={category === name ? "active" : ""}
                style={{
                  width: Math.max(2, (vol / summary.vol24) * 100) + "%",
                  backgroundColor: sectorColor[name] ?? "#64748b",
                }}
                title={`${name}: ${money(vol)} (${((vol / summary.vol24) * 100).toFixed(1)}%)`}
                aria-label={`Filter by ${name}`}
                onClick={() => onSelectCategory(category === name ? "" : name)}
              />
            ))}
          </div>
          <div className="sector-legend">
            {summary.sectors.slice(0, 5).map(([name, vol]) => (
              <button
                key={name}
                className={category === name ? "active" : ""}
                onClick={() => onSelectCategory(category === name ? "" : name)}
              >
                <i style={{ background: sectorColor[name] ?? "#64748b" }} />
                {name}{" "}
                <span className="mono">
                  {((vol / summary.vol24) * 100).toFixed(0)}%
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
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
      f.max <= 100 &&
      f.volume >= 0 &&
      f.liquidity >= 0 &&
      f.days >= 0
    )
      return f as typeof defaults;
  } catch {
    /* Storage is optional */
  }
  return defaults;
}

function loadOdds(): OddsFormat {
  try {
    const saved = localStorage.getItem("bckfv.odds");
    if (saved && oddsOrder.includes(saved as OddsFormat))
      return saved as OddsFormat;
  } catch {
    /* Storage is optional */
  }
  return "pct";
}

function savedList(): string[] {
  try {
    const values: unknown = JSON.parse(
      localStorage.getItem("watchlist") ?? "[]",
    );
    return Array.isArray(values)
      ? [
          ...new Set(
            values.filter(
              (id): id is string =>
                typeof id === "string" && /^\d{1,20}$/.test(id),
            ),
          ),
        ]
      : [];
  } catch {
    return [];
  }
}

function Catalog({
  term,
  oddsFormat,
  open,
  close,
}: {
  term: string;
  oddsFormat: OddsFormat;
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
            <b>{formatOdds(m.probability, oddsFormat)}</b>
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

type WalletSelection = {
  wallet: string;
  label?: string;
  fromSearch?: boolean;
};

function LazyFallback({ isError, label }: { isError: boolean; label: string }) {
  if (isError)
    return (
      <section className="panel empty big" role="status">
        <h2>Unable to load {label}</h2>
        <button className="control" onClick={() => location.reload()}>
          Reload terminal
        </button>
      </section>
    );
  return (
    <div className="empty big" role="status">
      <div className="skeleton-stack pad" aria-busy="true">
        <div className="skeleton-row tall" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    </div>
  );
}

function FlowTab({
  onMounted,
  ...props
}: ComponentProps<typeof import("./Flow").FlowView> & {
  onMounted?: () => void;
}) {
  const mod = useQuery({
    queryKey: ["chunk", "flow"],
    queryFn: loadFlow,
    staleTime: "static",
  });
  const View = mod.data?.FlowView;
  useEffect(() => {
    if (View) onMounted?.();
  }, [View, onMounted]);
  return View ? (
    <View {...props} />
  ) : (
    <LazyFallback isError={mod.isError} label="trade flow" />
  );
}

function TradersTab({
  onMounted,
  ...props
}: ComponentProps<typeof import("./Traders").TradersView> & {
  onMounted?: () => void;
}) {
  const mod = useQuery({
    queryKey: ["chunk", "traders"],
    queryFn: loadTraders,
    staleTime: "static",
  });
  const View = mod.data?.TradersView;
  useEffect(() => {
    if (View) onMounted?.();
  }, [View, onMounted]);
  return View ? (
    <View {...props} />
  ) : (
    <LazyFallback isError={mod.isError} label="traders view" />
  );
}

function LandscapeTab(
  props: ComponentProps<typeof import("./Landscape").Landscape>,
) {
  const mod = useQuery({
    queryKey: ["chunk", "landscape"],
    queryFn: loadLandscape,
    staleTime: "static",
  });
  const View = mod.data?.Landscape;
  return View ? (
    <View {...props} />
  ) : (
    <LazyFallback isError={mod.isError} label="market landscape" />
  );
}

function PaletteDialog(
  props: ComponentProps<typeof import("./CommandPalette").CommandPalette>,
) {
  const mod = useQuery({
    queryKey: ["chunk", "palette"],
    queryFn: loadPalette,
    staleTime: "static",
  });
  const View = mod.data?.CommandPalette;
  if (!View)
    return (
      <Modal label="Command palette" close={props.close}>
        <div className="dialog-heading">
          <h2>
            {mod.isError
              ? "Unable to load command palette"
              : "Loading commands…"}
          </h2>
          <Close close={props.close} />
        </div>
        {mod.isError && (
          <button className="control" onClick={() => location.reload()}>
            Reload terminal
          </button>
        )}
      </Modal>
    );
  return <View {...props} />;
}

function WalletDialog({
  selection,
  remember,
  close,
}: {
  selection: WalletSelection;
  remember: (wallet: string, name: string) => void;
  close: () => void;
}) {
  const profile = useWalletProfile(selection.wallet);
  const view = useQuery({
    queryKey: ["wallet-view"],
    queryFn: () => import("./WalletModal"),
    staleTime: "static",
  });
  const WalletModal = view.data?.WalletModal;
  if (!WalletModal)
    return (
      <Modal label="Trader profile" close={close}>
        <div className="dialog-heading">
          <h2>
            {view.isError
              ? "Unable to load the profile view"
              : "Loading profile…"}
          </h2>
          <Close close={close} />
        </div>
        {view.isError && (
          <button className="control" onClick={() => location.reload()}>
            Reload terminal
          </button>
        )}
      </Modal>
    );
  return (
    <WalletModal
      wallet={selection.wallet}
      profile={profile}
      label={selection.label}
      onViewed={selection.fromSearch ? remember : undefined}
      close={close}
    />
  );
}

function App() {
  const [light, setLight] = useState(
    () => document.documentElement.dataset.theme !== "dark",
  );
  const [oddsFormat, setOddsFormat] = useState<OddsFormat>(loadOdds);
  const alerts = useRules();
  const recentTraders = useRecentTraders();
  const [watch, setWatch] = useState(savedList);
  const [storageError, setStorageError] = useState(false);
  const [page, setPage] = useState(pageFromUrl);
  const isWatch = page === "Watchlist";
  const [text, setText] = useState("");
  const [catalog, setCatalog] = useState(false);
  const [palette, setPalette] = useState(false);
  const [walletInspect, setWalletInspect] = useState<WalletSelection | null>(
    null,
  );
  const [category, setCategory] = useState("");
  const [preset, setPreset] = useState<ScreenerPreset>("");
  const [filters, setFilters] = useState(() =>
    isWatch ? unlimited : loadFilters(),
  );
  const screener = useRef<{
    text: string;
    category: string;
    preset: ScreenerPreset;
    filters: typeof defaults;
  } | null>(null);
  const [chosen, setChosen] = useState("");
  const [detail, setDetail] = useState(location.hash.slice(1));
  const search = useRef<HTMLInputElement>(null);
  const nav = useRef<HTMLElement>(null);
  const pendingSearchFocus = useRef(false);
  const flushPendingSearchFocus = useCallback(() => {
    if (!pendingSearchFocus.current) return;
    pendingSearchFocus.current = false;
    if (document.querySelector("dialog[open]")) return;
    document.querySelector<HTMLInputElement>("main .search input")?.focus();
  }, []);
  useEffect(() => {
    const strip = nav.current;
    const active = strip?.querySelector("button[aria-current]");
    if (!strip || !active) return;
    const item = active.getBoundingClientRect();
    const bounds = strip.getBoundingClientRect();
    if (item.right > bounds.right)
      strip.scrollLeft += item.right - bounds.right;
    else if (item.left < bounds.left)
      strip.scrollLeft -= bounds.left - item.left;
  }, [page, watch.length]);
  const isScreenerPage =
    page === "Markets" || page === "Landscape" || page === "Watchlist";

  const overview = useQuery({
    queryKey: ["overview", sampleMode],
    queryFn: ({ signal }) =>
      get<Overview>(sampleMode ? "?sample=true" : "", signal),
    refetchInterval: sampleMode ? false : 120000,
  });
  const data = overview.data;
  const sample = data?.source === "sample";
  const canSearch = !sample && text.trim().length >= 2;
  const all = useMemo(() => data?.markets ?? [], [data?.markets]);
  const detailId = /^\d{1,20}$/.test(detail) ? detail : "";
  const marketIds = useMemo(() => new Set(all.map((m) => m.id)), [all]);
  const missing = useMemo(
    () =>
      [
        ...new Set([
          ...(isWatch ? watch : []),
          ...alerts.rules.filter((r) => !r.hit).map((r) => r.id),
          detailId,
        ]),
      ].filter((id) => id && data && !sample && !marketIds.has(id)),
    [isWatch, watch, alerts.rules, detailId, data, sample, marketIds],
  );
  const extra = useQueries({ queries: missing.map(marketQuery) });
  const extraAvailable = useStableArray(
    extra.flatMap((q) =>
      q.data && !(q.error instanceof MissingMarketError) ? [q.data] : [],
    ),
  );
  const extraQuotes = useStableArray(
    extra.flatMap((q) => (q.data && !q.isError && !q.isStale ? [q.data] : [])),
  );
  const available = useMemo(
    () => (extraAvailable.length ? all.concat(extraAvailable) : all),
    [all, extraAvailable],
  );
  const quotes = useMemo(
    () => (extraQuotes.length ? all.concat(extraQuotes) : all),
    [all, extraQuotes],
  );
  const watchIds = useMemo(() => new Set(watch), [watch]);
  const source = useMemo(
    () => (isWatch ? available.filter((m) => watchIds.has(m.id)) : all),
    [isWatch, available, watchIds, all],
  );
  const missingWatch = missing.filter(
    (id, i) =>
      isWatch &&
      watchIds.has(id) &&
      extra[i].error instanceof MissingMarketError,
  );
  const failedWatch = extra.filter(
    (q, i) =>
      isWatch &&
      watchIds.has(missing[i]) &&
      q.isError &&
      !(q.error instanceof MissingMarketError),
  );
  const loadingWatch = extra.some(
    (q, i) => isWatch && watchIds.has(missing[i]) && q.isPending,
  );
  const detailQuery = extra[missing.indexOf(detailId)];
  const rows = useMemo(() => {
    const base = filterMarkets(
      source,
      filters,
      text,
      category,
      data?.timestamp,
    );
    return applyPreset(base, preset, data?.timestamp);
  }, [source, filters, text, category, preset, data?.timestamp]);

  const market = useMemo(
    () => rows.find((m) => m.id === chosen) ?? focusMarket(rows),
    [rows, chosen],
  );
  const active = available.find((m) => m.id === detailId);
  const detailFailed =
    detailQuery?.isError && !(detailQuery.error instanceof MissingMarketError);
  const stale = overview.isError || data?.source === "cached";
  const emptyList = isWatch && !watch.length;

  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === "watchlist" || e.key === null) setWatch(savedList());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = light ? "light" : "dark";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", light ? "#ffffff" : "#0e131b");
    try {
      localStorage.setItem("theme", light ? "light" : "dark");
    } catch {
      /* Keep the theme in memory. */
    }
  }, [light]);

  useEffect(() => {
    try {
      localStorage.setItem("bckfv.odds", oddsFormat);
    } catch {
      /* Keep preference in memory. */
    }
  }, [oddsFormat]);

  useEffect(() => {
    const root = document.documentElement;
    function pointer() {
      root.toggleAttribute("data-pointer", true);
    }
    function keyboard(e: KeyboardEvent) {
      if (!["Shift", "Control", "Alt", "Meta"].includes(e.key))
        root.removeAttribute("data-pointer");
    }
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", keyboard, true);
    return () => {
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", keyboard, true);
    };
  }, []);

  const handlers = useRef({
    sync: () => {},
    shortcut: (_e: KeyboardEvent) => {},
  });
  handlers.current = {
    sync() {
      const next = pageFromUrl();
      if (next !== page) selectPage(next);
      if (location.hash.slice(1) !== detail) setWalletInspect(null);
      setDetail(location.hash.slice(1));
    },
    shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (
          e.repeat ||
          !data ||
          (!palette && document.querySelector("dialog[open]"))
        )
          return;
        setPalette((openNow) => !openNow);
        return;
      }
      if (document.querySelector("dialog[open]")) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key === "Escape" && search.current) {
        setText("");
        search.current.blur();
      }
      if (
        tag !== "INPUT" &&
        tag !== "TEXTAREA" &&
        tag !== "SELECT" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        if (e.key === "/") {
          const field =
            document.querySelector<HTMLInputElement>("main .search input");
          if (field) {
            e.preventDefault();
            field.focus();
          } else if (page === "Flow" || page === "Traders") {
            e.preventDefault();
            pendingSearchFocus.current = true;
          }
          return;
        }
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < pages.length) {
          e.preventDefault();
          navigate(pages[idx]);
        }
      }
    },
  };

  useEffect(() => {
    const onSync = () => handlers.current.sync();
    const onKey = (e: KeyboardEvent) => handlers.current.shortcut(e);
    window.addEventListener("hashchange", onSync);
    window.addEventListener("popstate", onSync);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("hashchange", onSync);
      window.removeEventListener("popstate", onSync);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const saveWatch = useCallback((next: string[]) => {
    setWatch(next);
    try {
      localStorage.setItem("watchlist", JSON.stringify(next));
    } catch {
      setStorageError(true);
    }
  }, []);
  const toggle = useCallback((id: string) => {
    setWatch((prev) => {
      const next = prev.includes(id)
        ? prev.filter((v) => v !== id)
        : [...prev, id];
      try {
        localStorage.setItem("watchlist", JSON.stringify(next));
      } catch {
        setStorageError(true);
      }
      return next;
    });
  }, []);
  function reset() {
    setText("");
    setCategory("");
    setPreset("");
    setFilters(unlimited);
  }
  function selectPage(next: Page) {
    if (next === "Watchlist" && !isWatch) {
      screener.current = { text, category, preset, filters };
      reset();
    } else if (isWatch && next !== "Watchlist") {
      setText(screener.current?.text ?? "");
      setCategory(screener.current?.category ?? "");
      setPreset(screener.current?.preset ?? "");
      setFilters(screener.current?.filters ?? loadFilters());
      screener.current = null;
    }
    pendingSearchFocus.current = false;
    setWalletInspect(null);
    setCatalog(false);
    setPalette(false);
    setPage(next);
  }
  function navigate(next: Page) {
    if (next !== page || detail) {
      const url = new URL(location.href);
      if (next === "Markets") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next.toLowerCase());
      url.hash = "";
      history.pushState(null, "", url);
      setDetail("");
      selectPage(next);
    }
    window.scrollTo(0, 0);
  }
  const openMarket = useCallback((id: string) => {
    const url = new URL(location.href);
    const hasDetail = /^\d{1,20}$/.test(location.hash.slice(1));
    url.hash = id;
    if (hasDetail) history.replaceState(history.state, "", url);
    else history.pushState({ marketDialog: true }, "", url);
    setDetail(id);
  }, []);
  const open = useCallback(
    (m: Market) => {
      openMarket(m.id);
    },
    [openMarket],
  );
  const choose = useCallback((m: Market) => {
    setChosen(m.id);
    if (window.innerWidth <= 940)
      document
        .querySelector(".market-panel")
        ?.scrollIntoView({ block: "start" });
  }, []);
  function close() {
    if (history.state?.marketDialog && history.length > 1) {
      history.back();
      return;
    }
    history.replaceState(null, "", location.pathname + location.search);
    setDetail("");
  }
  function cycleOdds() {
    const idx = oddsOrder.indexOf(oddsFormat);
    setOddsFormat(oddsOrder[(idx + 1) % oddsOrder.length]);
  }
  function toggleTheme(e?: React.MouseEvent<HTMLButtonElement>) {
    const next = !light;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const apply = () => {
      document.documentElement.dataset.theme = next ? "light" : "dark";
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", next ? "#ffffff" : "#0e131b");
      flushSync(() => setLight(next));
    };

    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { finished: Promise<void> };
    };
    if (!reduced && typeof doc.startViewTransition === "function") {
      const rect = e?.currentTarget.getBoundingClientRect();
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 64;
      const y = rect ? rect.top + rect.height / 2 : 30;
      const radius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );
      const root = document.documentElement;
      root.style.setProperty("--theme-x", x + "px");
      root.style.setProperty("--theme-y", y + "px");
      root.style.setProperty("--theme-r", Math.ceil(radius) + "px");
      root.classList.add("theme-vt");
      const vt = doc.startViewTransition(apply);
      vt.finished.finally(() => root.classList.remove("theme-vt"));
      return;
    }

    if (!reduced) {
      const root = document.documentElement;
      root.classList.add("theme-switching");
      window.setTimeout(() => root.classList.remove("theme-switching"), 320);
    }
    setLight(next);
  }
  const themeLabel = light ? "Use dark theme" : "Use light theme";
  const navIcons = [LayoutGrid, Activity, Trophy, Box, Star];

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
              setPreset("");
              setFilters(defaults);
            }}
          >
            <img src={import.meta.env.BASE_URL + "mark.svg"} alt="" />
            bckfv <span>Terminal</span>
          </button>
          <nav ref={nav}>
            {pages.map((name, i) => {
              const Icon = navIcons[i];
              const prefetch =
                name === "Flow"
                  ? () => prefetchChunk("flow", loadFlow)
                  : name === "Traders"
                    ? () => prefetchChunk("traders", loadTraders)
                    : name === "Landscape"
                      ? () => prefetchChunk("landscape", loadLandscape)
                      : undefined;
              return (
                <button
                  key={name}
                  onPointerEnter={prefetch}
                  onFocus={prefetch}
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
                ? overview.isError
                  ? "Offline"
                  : "Connecting"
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
            <button
              className="odds-btn"
              title="Switch odds display format (% / ¢ / Decimal / American)"
              aria-label={"Odds format " + oddsLabels[oddsFormat]}
              onClick={cycleOdds}
            >
              {oddsLabels[oddsFormat]}
            </button>
            <button
              className="cmd-btn"
              title="Command palette (Ctrl+K / ⌘K)"
              aria-label="Open command palette"
              disabled={!data}
              onPointerEnter={() => prefetchChunk("palette", loadPalette)}
              onFocus={() => prefetchChunk("palette", loadPalette)}
              onClick={() => setPalette(true)}
            >
              <Command size={14} />
              <kbd>K</kbd>
            </button>
            <Alerts
              store={alerts}
              markets={quotes}
              enabled={!!data && !sample && !stale}
              open={openMarket}
            />
            <button
              className="icon theme-btn"
              title={themeLabel}
              aria-label={themeLabel}
              onClick={toggleTheme}
            >
              <span key={light ? "light" : "dark"} className="theme-glyph">
                {light ? <Moon /> : <Sun />}
              </span>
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
        {!data && isScreenerPage ? (
          <div className="empty big" role="status">
            {overview.isPending ? (
              <div className="skeleton-stack pad" aria-busy="true">
                <div className="skeleton-row tall" />
                <div className="skeleton-row" />
                <div className="skeleton-row" />
              </div>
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
            {data && (sample || stale) && (
              <div className="notice" role="status">
                {sample ? "Sample data" : "Last available quotes"} from{" "}
                {date(data.timestamp, true)} at {clock(data.timestamp)} UTC ·{" "}
                {sampleMode ? (
                  <a href={liveFeedUrl()}>Return to live feed</a>
                ) : isScreenerPage ? (
                  "Live feed unavailable"
                ) : (
                  "Market quotes unavailable. This section uses a separate live feed."
                )}
              </div>
            )}
            {data?.partial && isScreenerPage && (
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
            {failedWatch.length > 0 && (
              <div className="notice" role="status">
                Could not refresh {failedWatch.length} saved{" "}
                {failedWatch.length === 1 ? "market" : "markets"}. Your list is
                unchanged.{" "}
                <button
                  disabled={failedWatch.some((q) => q.isFetching)}
                  onClick={() => failedWatch.forEach((q) => void q.refetch())}
                >
                  Retry saved markets
                </button>
              </div>
            )}
            {missingWatch.length > 0 && (
              <div className="notice">
                {missingWatch.length} saved{" "}
                {missingWatch.length === 1 ? "market is" : "markets are"} closed
                or unavailable.{" "}
                <button
                  onClick={() =>
                    saveWatch(watch.filter((id) => !missingWatch.includes(id)))
                  }
                >
                  Remove unavailable
                </button>
              </div>
            )}

            <div key={page} className="page-stage">
              {page === "Flow" && (
                <FlowTab
                  onMounted={flushPendingSearchFocus}
                  sample={sampleMode}
                  markets={sample ? [] : available}
                  oddsFormat={oddsFormat}
                  onOpenMarket={open}
                  onInspectWallet={(wallet, label) =>
                    setWalletInspect({ wallet, label })
                  }
                />
              )}

              {page === "Traders" && (
                <TradersTab
                  onMounted={flushPendingSearchFocus}
                  sample={sampleMode}
                  recent={recentTraders.recent}
                  clearRecent={recentTraders.clear}
                  onSearchResult={(wallet, label) =>
                    setWalletInspect({ wallet, label, fromSearch: true })
                  }
                  onInspectWallet={(wallet, label) =>
                    setWalletInspect({ wallet, label })
                  }
                />
              )}

              {data && isScreenerPage && (
                <>
                  {!emptyList && (
                    <Stats
                      rows={rows}
                      watch={isWatch}
                      category={category}
                      onSelectCategory={setCategory}
                    />
                  )}
                  {market &&
                    (page === "Landscape" ? (
                      <LandscapeTab
                        rows={rows}
                        timestamp={data.timestamp}
                        oddsFormat={oddsFormat}
                        open={open}
                      />
                    ) : (
                      <div className="split">
                        <MarketPanel
                          alerts={alerts}
                          market={market}
                          rows={rows}
                          sample={sample}
                          paused={Boolean(detailId || walletInspect)}
                          saved={watchIds.has(market.id)}
                          oddsFormat={oddsFormat}
                          toggle={() => toggle(market.id)}
                          choose={choose}
                          open={() => open(market)}
                          onInspectWallet={(wallet, label) =>
                            setWalletInspect({ wallet, label })
                          }
                        />
                        <Movers
                          rows={rows}
                          choose={choose}
                          selected={market.id}
                          oddsFormat={oddsFormat}
                        />
                      </div>
                    ))}
                  {!emptyList && (
                    <>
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
                              c === category ||
                              source.some((m) => m.category === c),
                          )}
                          select={setCategory}
                          filters={filters}
                          apply={setFilters}
                          rows={rows}
                          timestamp={data.timestamp}
                        />
                      </div>
                      <PresetBar preset={preset} select={setPreset} />
                    </>
                  )}
                  {rows.length ? (
                    <MarketTable
                      scope={JSON.stringify([
                        page,
                        category,
                        preset,
                        filters,
                        text,
                      ])}
                      timestamp={data.timestamp}
                      rows={rows}
                      sample={sample}
                      watchIds={watchIds}
                      oddsFormat={oddsFormat}
                      toggle={toggle}
                      open={open}
                    />
                  ) : (
                    <div className="empty big" role="status">
                      {loadingWatch ? (
                        "Loading saved markets…"
                      ) : isWatch && watch.length > 0 && !source.length ? (
                        <h2>
                          {sample
                            ? "No saved markets in this sample"
                            : "No saved markets available"}
                        </h2>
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
                </>
              )}
            </div>

            {catalog && (
              <Catalog
                term={text.trim()}
                oddsFormat={oddsFormat}
                close={() => setCatalog(false)}
                open={(m) => {
                  setCatalog(false);
                  setText("");
                  open(m);
                }}
              />
            )}

            {palette && data && (
              <PaletteDialog
                markets={available}
                oddsFormat={oddsFormat}
                light={light}
                sample={sample}
                onNavigate={navigate}
                onOpenMarket={open}
                onSelectPreset={setPreset}
                onToggleTheme={() => toggleTheme()}
                onCycleOdds={cycleOdds}
                onExportCsv={() => exportMarketsCsv(rows, data.timestamp)}
                onInspectWallet={(wallet, label) =>
                  setWalletInspect({ wallet, label })
                }
                close={() => setPalette(false)}
              />
            )}

            {walletInspect && (
              <WalletDialog
                key={walletInspect.wallet}
                selection={walletInspect}
                remember={recentTraders.remember}
                close={() => setWalletInspect(null)}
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
                    paused={Boolean(walletInspect)}
                    saved={watchIds.has(active.id)}
                    oddsFormat={oddsFormat}
                    toggle={() => toggle(active.id)}
                    choose={open}
                    close={close}
                    onInspectWallet={(wallet, label) =>
                      setWalletInspect({ wallet, label })
                    }
                  />
                ) : (
                  <div className="dialog-heading">
                    <h2>
                      {detailQuery?.isPending || (!data && overview.isPending)
                        ? "Loading market…"
                        : detailFailed || !data
                          ? "Unable to load market"
                          : "Market closed or unavailable"}
                    </h2>
                    {(detailFailed || (!data && overview.isError)) && (
                      <button
                        className="control"
                        disabled={
                          detailQuery?.isFetching || overview.isFetching
                        }
                        onClick={() =>
                          detailQuery
                            ? detailQuery.refetch()
                            : overview.refetch()
                        }
                      >
                        Retry market
                      </button>
                    )}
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
                · Polymarket Gamma, Data API v2 &amp; CLOB
              </span>
              <span>
                {isScreenerPage
                  ? `${rows.length} of ${source.length} markets · `
                  : ""}
                All times UTC · <kbd>⌘K</kbd> commands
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
    <LucideProvider size={17} strokeWidth={1.5}>
      <App />
    </LucideProvider>
  </QueryClientProvider>,
);
