import { Alerts, useRules, type MarketStatus } from "./alerts";
import { snapshotQuote } from "./alertRules";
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
  CornerDownLeft,
  Layers,
  LayoutGrid,
  LucideProvider,
  Moon,
  RefreshCw,
  Search,
  SquareTerminal,
  Star,
  Sun,
  Trophy,
  Waves,
  X,
} from "lucide-react";
import { get, marketQuery, MissingMarketError, useWalletProfile } from "./api";
import { Catalog } from "./Catalog";
import { CommandPalette } from "./CommandPalette";
import { FlowView } from "./Flow";
import { TradersView } from "./Traders";
import { MarketPanel, Movers } from "./MarketPanel";
import { Controls, exportMarketsCsv, MarketTable, PresetBar } from "./Table";
import {
  Close,
  liveFeedUrl,
  Modal,
  paletteKeys,
  Segments,
  shortcutKey,
} from "./ui";
import { useRecentTraders, useTrackedWallets } from "./savedWallets";
import { TrackedWallets } from "./TrackedWallets";
import {
  categories,
  clearView,
  isScreener,
  marketIdRe,
  pageOf,
  pages,
  readView,
  validFilters,
  walletOf,
  writeView,
  type Page,
  type ViewState,
  type WatchView,
} from "./urlState";
import {
  applyPreset,
  clock,
  date,
  defaults,
  filterMarkets,
  focusMarket,
  median,
  money,
  pct,
  spreadCents,
  unlimited,
  type Market,
  type OddsFormat,
  type Overview,
  type Range,
  type ScreenerPreset,
} from "./market";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
const landscapeQuery = {
  queryKey: ["chunk", "landscape"],
  queryFn: () => import("./Landscape"),
  staleTime: "static",
} as const;

function prefetchLandscape() {
  void client.prefetchQuery(landscapeQuery);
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
const shortcutsKey = "bckfv.shortcuts";
function loadShortcuts() {
  try {
    return localStorage.getItem(shortcutsKey) !== "off";
  } catch {
    return true;
  }
}

const urlParams = () => new URLSearchParams(location.search);

const oddsOrder: OddsFormat[] = ["pct", "cents", "dec", "us"];
const oddsLabels: Record<OddsFormat, string> = {
  pct: "%",
  cents: "¢",
  dec: "Dec",
  us: "US",
};
const sectorColor: Record<string, string> = {
  Politics: "var(--series)",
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
  onSelectCategory,
}: {
  rows: Market[];
  watch: boolean;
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
          <div className="sector-bar" aria-hidden="true">
            {summary.sectors.map(([name, vol]) => (
              <span
                key={name}
                style={{
                  width: (vol / summary.vol24) * 100 + "%",
                  backgroundColor: sectorColor[name] ?? "#64748b",
                }}
                title={`${name}: ${money(vol)} (${((vol / summary.vol24) * 100).toFixed(1)}%)`}
              />
            ))}
          </div>
          <div className="sector-legend">
            {summary.sectors.map(([name, vol]) => (
              <button
                key={name}
                title={`Show only ${name} · ${money(vol)}`}
                onClick={() => onSelectCategory(name)}
              >
                <i style={{ background: sectorColor[name] ?? "#64748b" }} />
                {name}{" "}
                <span className="mono">
                  {pct(vol / summary.vol24, vol / summary.vol24 < 0.01 ? 1 : 0)}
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
    if (validFilters(f)) return f;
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

type WalletSelection = {
  wallet: string;
  label?: string;
  fromSearch?: boolean;
};

function walletFromUrl(): WalletSelection | null {
  const wallet = sampleMode ? "" : walletOf(urlParams());
  return wallet ? { wallet, label: history.state?.label } : null;
}

function LazyFallback({ isError, label }: { isError: boolean; label: string }) {
  if (isError)
    return (
      <section className="panel empty big">
        <h2>Unable to load {label}</h2>
        <button className="control" onClick={() => location.reload()}>
          Reload terminal
        </button>
      </section>
    );
  return (
    <div className="empty big" aria-hidden="true">
      <div className="skeleton-stack pad">
        <div className="skeleton-row tall" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="page-skeleton" aria-hidden="true">
      <div className="skeleton-row tall" />
      <div className="split">
        <div className="skeleton-row panel-size" />
        <div className="skeleton-row panel-size" />
      </div>
    </div>
  );
}

// Stays mounted and starts empty, so screen readers hear every change of its text.
function LoadStatus({
  markets,
  landscape,
}: {
  markets: "pending" | "error" | "success";
  landscape: boolean;
}) {
  const chunk = useQuery({ ...landscapeQuery, enabled: landscape });
  const status = landscape ? chunk.status : markets;
  const label = landscape ? "market landscape" : "markets";
  const message =
    status === "pending"
      ? `Loading ${label}`
      : status === "error"
        ? `Unable to load ${label}`
        : "";
  const [announced, setAnnounced] = useState("");
  useEffect(() => setAnnounced(message), [message]);
  return (
    <span className="sr-only" role="status">
      {announced}
    </span>
  );
}

function LandscapeTab(
  props: ComponentProps<typeof import("./Landscape").Landscape>,
) {
  const mod = useQuery(landscapeQuery);
  const View = mod.data?.Landscape;
  return View ? (
    <View {...props} />
  ) : (
    <LazyFallback isError={mod.isError} label="market landscape" />
  );
}

function WalletDialog({
  selection,
  remember,
  close,
  ...links
}: {
  selection: WalletSelection;
  remember: (wallet: string, name: string) => void;
  close: () => void;
} & Pick<
  ComponentProps<typeof import("./WalletModal").WalletModal>,
  | "oddsFormat"
  | "tracked"
  | "trackingFull"
  | "toggleTracked"
  | "byCondition"
  | "openMarket"
>) {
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
      {...links}
    />
  );
}

function App() {
  const [light, setLight] = useState(
    () => document.documentElement.dataset.theme !== "dark",
  );
  const [oddsFormat, setOddsFormat] = useState<OddsFormat>(loadOdds);
  const [shortcuts, setShortcuts] = useState(loadShortcuts);
  const alerts = useRules();
  const recentTraders = useRecentTraders();
  const tracked = useTrackedWallets();
  const [initial] = useState(() => readView(urlParams(), loadFilters()));
  const [watch, setWatch] = useState(savedList);
  const [storageError, setStorageError] = useState(false);
  const [page, setPage] = useState(() => pageOf(urlParams()));
  const isWatch = page === "Watchlist";
  const [text, setText] = useState(initial.text);
  const [catalog, setCatalog] = useState<string | null>(null);
  const [palette, setPalette] = useState(false);
  const [walletInspect, setWalletInspect] = useState(walletFromUrl);
  const [category, setCategory] = useState(initial.category);
  const [preset, setPreset] = useState<ScreenerPreset>(initial.preset);
  const [filters, setFilters] = useState(initial.filters);
  const [order, setOrder] = useState(initial.order);
  const [watchView, setWatchView] = useState<WatchView>(initial.watchView);
  const showWallets = isWatch && watchView === "wallets";
  const [range, setRange] = useState<Range>(initial.range);
  const [compareId, setCompareId] = useState(initial.compare);
  const screener = useRef<{
    text: string;
    category: string;
    preset: ScreenerPreset;
    filters: typeof defaults;
  } | null>(null);
  const [chosen, setChosen] = useState(initial.market);
  const [detail, setDetail] = useState(location.hash.slice(1));
  const search = useRef<HTMLInputElement>(null);
  const nav = useRef<HTMLElement>(null);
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
  const isScreenerPage = isScreener(page);

  const backgroundChecks =
    alerts.notifications === "on" && alerts.rules.some((r) => !r.hit);
  const overview = useQuery({
    queryKey: ["overview", sampleMode],
    queryFn: ({ signal }) =>
      get<Overview>(sampleMode ? "?sample=true" : "", signal),
    staleTime: 120000,
    refetchInterval: sampleMode ? false : 120000,
    refetchOnWindowFocus: !sampleMode,
    refetchIntervalInBackground: backgroundChecks,
  });
  const data = overview.data;
  const sample = data?.source === "sample";
  const canSearch = !sample && text.trim().length >= 2;
  const all = useMemo(() => data?.markets ?? [], [data?.markets]);
  const detailId = marketIdRe.test(detail) ? detail : "";
  const hasPanel = page === "Markets" || page === "Watchlist" || !!detailId;
  const marketIds = useMemo(() => new Set(all.map((m) => m.id)), [all]);
  // A shared comparison needs its own main market, even outside the loaded list.
  const mainId = hasPanel && !detailId && compareId ? chosen : "";
  const settled = !!data || overview.failureCount > 0;
  const missing = useMemo(() => {
    const live = !!data && !sample;
    // A shared link must open even when the overview cannot be loaded.
    const linked = settled && !sampleMode;
    return [
      ...new Set([
        ...(live && isWatch ? watch : []),
        ...(live ? alerts.rules.filter((r) => !r.hit).map((r) => r.id) : []),
        ...(linked ? [detailId, hasPanel ? compareId : "", mainId] : []),
      ]),
    ].filter((id) => id && !marketIds.has(id));
  }, [
    isWatch,
    watch,
    alerts.rules,
    detailId,
    compareId,
    mainId,
    hasPanel,
    settled,
    data,
    sample,
    marketIds,
  ]);
  const extra = useQueries({
    queries: missing.map((id) => ({
      ...marketQuery(id, [detailId, compareId, mainId].includes(id)),
      refetchIntervalInBackground: backgroundChecks,
    })),
  });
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
    () =>
      all
        .concat(extraQuotes)
        .map((m) =>
          snapshotQuote(m.id, m.probability, m.asOf ?? data?.timestamp ?? 0),
        ),
    [all, extraQuotes, data?.timestamp],
  );
  const alertStatuses = new Map<string, MarketStatus>();
  for (const m of available)
    if (m.end !== null && m.end * 1000 < Date.now())
      alertStatuses.set(m.id, "ended");
  missing.forEach((id, i) => {
    const { error } = extra[i];
    if (error)
      alertStatuses.set(
        id,
        error instanceof MissingMarketError ? "closed" : "failed",
      );
  });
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
  const compareQuery = extra[missing.indexOf(compareId)];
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
    () =>
      // Filters narrow the table. They do not replace the market on screen.
      (isWatch && !compareId ? source : available).find(
        (m) => m.id === chosen,
      ) ?? focusMarket(rows),
    [rows, chosen, isWatch, compareId, available, source],
  );
  const active = available.find((m) => m.id === detailId);
  const detailFailed =
    detailQuery?.isError && !(detailQuery.error instanceof MissingMarketError);
  const stale = overview.isError || data?.source === "cached";
  const byCondition = useMemo(
    () =>
      new Map(
        (sample ? extraAvailable : available).flatMap((m) =>
          m.condition ? [[m.condition.toLowerCase(), m] as const] : [],
        ),
      ),
    [sample, extraAvailable, available],
  );
  function isStale(m: Market) {
    return marketIds.has(m.id)
      ? stale
      : !!extra[missing.indexOf(m.id)]?.isError;
  }
  function exportRows() {
    if (!data) return;
    exportMarketsCsv(rows, data.timestamp, (m) =>
      sample && marketIds.has(m.id)
        ? "sample"
        : isStale(m)
          ? "stale"
          : "current",
    );
  }
  const emptyList = isWatch && !watch.length;

  const view: ViewState = {
    text,
    category,
    preset,
    filters,
    order,
    watchView,
    range,
    market: chosen,
    compare: compareId,
  };
  const viewUrl = new URL(location.href);
  writeView(viewUrl.searchParams, view, {
    startup: loadFilters(),
    chart: hasPanel,
  });
  const viewSearch = viewUrl.search;
  useEffect(() => {
    if (viewSearch === location.search) return;
    try {
      history.replaceState(
        history.state,
        "",
        location.pathname + viewSearch + location.hash,
      );
    } catch {
      // Safari limits how often the address may change. The next edit retries.
    }
  }, [viewSearch]);

  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === "watchlist" || e.key === null) setWatch(savedList());
      if (e.key === shortcutsKey || e.key === null)
        setShortcuts(loadShortcuts());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = light ? "light" : "dark";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", light ? "#ffffff" : "#0e131b");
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

  const goingBack = useRef(false);
  const handlers = useRef({
    sync: () => {},
    shortcut: (_e: KeyboardEvent) => {},
  });
  handlers.current = {
    sync() {
      goingBack.current = false;
      const params = urlParams();
      const next = pageOf(params);
      if (next !== page) selectPage(next);
      const hash = location.hash.slice(1);
      setDetail(hash);
      setWalletInspect((current) => {
        const linked = walletFromUrl();
        return current?.wallet === linked?.wallet ? current : linked;
      });
      const saved = readView(params, loadFilters());
      if (isScreener(next)) {
        setText(saved.text);
        setCategory(saved.category);
        setPreset(saved.preset);
        setFilters(saved.filters);
      }
      if (next === "Markets" || next === "Watchlist") {
        setOrder(saved.order);
        setChosen(saved.market);
      }
      if (next === "Watchlist") setWatchView(saved.watchView);
      if (next === "Markets" || next === "Watchlist" || marketIdRe.test(hash)) {
        setRange(saved.range);
        setCompareId(saved.compare);
      }
    },
    shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return;
      const key = shortcutKey(e);
      if ((e.metaKey || e.ctrlKey) && !e.altKey && key.toLowerCase() === "k") {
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
      if (e.key === "Escape" && search.current) {
        setText("");
        search.current.blur();
      }
      if (shortcuts && key && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (key === "/") {
          const field =
            document.querySelector<HTMLInputElement>("main .search input");
          if (field) {
            e.preventDefault();
            field.focus();
          }
          return;
        }
        const idx = Number(key) - 1;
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
    setWalletInspect(null);
    setCatalog(null);
    setPalette(false);
    setPage(next);
  }
  function navigate(next: Page) {
    if (next !== page || detail) {
      const url = new URL(location.href);
      clearView(url.searchParams);
      if (next === "Markets") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next.toLowerCase());
      url.hash = "";
      history.pushState(null, "", url);
      setDetail("");
      selectPage(next);
    }
    window.scrollTo(0, 0);
  }
  const focusId = useRef<string>(undefined);
  focusId.current = hasPanel ? market?.id : undefined;
  // Every opened dialog is a history entry, so Back closes the top one.
  const openMarket = useCallback((id: string) => {
    const url = new URL(location.href);
    const over = url.searchParams.has("wallet");
    const replace = marketIdRe.test(location.hash.slice(1)) && !over;
    const compared = url.searchParams.get("compare");
    // A comparison belongs to the market it was made for.
    if (compared && (compared === id || (!replace && focusId.current !== id))) {
      url.searchParams.delete("compare");
      setCompareId("");
    }
    url.searchParams.delete("wallet");
    url.hash = id;
    if (replace) history.replaceState(history.state, "", url);
    else history.pushState({ dialog: true }, "", url);
    setDetail(id);
    setWalletInspect(null);
  }, []);
  const open = useCallback(
    (m: Market) => {
      openMarket(m.id);
    },
    [openMarket],
  );
  const inspectWallet = useCallback(
    (wallet: string, label?: string, fromSearch?: boolean) => {
      const url = new URL(location.href);
      url.searchParams.set("wallet", wallet.toLowerCase());
      if (url.href !== location.href)
        history.pushState({ dialog: true, label }, "", url);
      setWalletInspect({ wallet: wallet.toLowerCase(), label, fromSearch });
    },
    [],
  );
  const choose = useCallback((m: Market) => {
    setChosen(m.id);
    setCompareId((current) => (current === m.id ? "" : current));
    if (window.innerWidth <= 940)
      document
        .querySelector(".market-panel")
        ?.scrollIntoView({ block: "start" });
  }, []);
  function close() {
    if (history.state?.dialog && history.length > 1) {
      // The dialog stays until popstate. A second close must not go back twice.
      if (!goingBack.current) history.back();
      goingBack.current = true;
      return;
    }
    // A shared link has no entry behind it, so remove only the top dialog.
    const url = new URL(location.href);
    if (walletInspect) url.searchParams.delete("wallet");
    else {
      url.hash = "";
      url.searchParams.delete("compare");
      setDetail("");
      setCompareId("");
    }
    history.replaceState(null, "", url.pathname + url.search + url.hash);
    setWalletInspect(null);
  }
  function cycleOdds() {
    const idx = oddsOrder.indexOf(oddsFormat);
    setOddsFormat(oddsOrder[(idx + 1) % oddsOrder.length]);
  }
  function toggleTheme(e?: React.MouseEvent<HTMLButtonElement>) {
    const next = !light;
    try {
      localStorage.setItem("theme", next ? "light" : "dark");
    } catch {
      /* Keep the theme in memory. */
    }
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
  function toggleShortcuts() {
    setShortcuts(!shortcuts);
    try {
      localStorage.setItem(shortcutsKey, shortcuts ? "off" : "on");
    } catch {
      /* Keep the choice in memory. */
    }
  }
  const panel = (m: Market) => ({
    alerts,
    market: m,
    timestamp: data?.timestamp ?? 0,
    stale: isStale(m),
    saved: watchIds.has(m.id),
    oddsFormat,
    toggle: () => toggle(m.id),
    range,
    setRange,
    compareId,
    setCompareId,
    compared: available.find((item) => item.id === compareId),
    compareQuery,
    onInspectWallet: inspectWallet,
  });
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
                name === "Landscape" ? prefetchLandscape : undefined;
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
              title={`Command palette (${paletteKeys})`}
              aria-label={`Open command palette, ${paletteKeys}`}
              disabled={!data}
              onClick={() => setPalette(true)}
            >
              <SquareTerminal size={14} />
              <kbd>{paletteKeys}</kbd>
            </button>
            <Alerts
              store={alerts}
              quotes={quotes}
              statuses={alertStatuses}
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
        <LoadStatus
          markets={
            data || !isScreenerPage || showWallets ? "success" : overview.status
          }
          landscape={!!market && page === "Landscape" && rows.length > 0}
        />
        {isWatch &&
          (watch.length > 0 || tracked.list.length > 0 || showWallets) && (
            <Segments<WatchView>
              label="Watchlist section"
              items={[
                ["markets", `Markets ${watch.length}`],
                ["wallets", `Wallets ${tracked.list.length}`],
              ]}
              selected={watchView}
              select={setWatchView}
            />
          )}
        {!data && isScreenerPage && !showWallets ? (
          overview.isPending ? (
            <PageSkeleton />
          ) : (
            <div className="empty big">
              <h2>Unable to load markets</h2>
              <button className="control" onClick={() => overview.refetch()}>
                Try again
              </button>
            </div>
          )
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
            {(storageError || tracked.failed) && (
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
                <FlowView
                  sample={sampleMode}
                  byCondition={byCondition}
                  tracked={tracked.ids}
                  oddsFormat={oddsFormat}
                  onOpenMarket={open}
                  onInspectWallet={inspectWallet}
                />
              )}

              {page === "Traders" && (
                <TradersView
                  sample={sampleMode}
                  recent={recentTraders.recent}
                  clearRecent={recentTraders.clear}
                  onSearchResult={(wallet, label) =>
                    inspectWallet(wallet, label, true)
                  }
                  onInspectWallet={inspectWallet}
                />
              )}

              {showWallets && (
                <TrackedWallets
                  wallets={tracked.list}
                  sample={sampleMode}
                  inspect={inspectWallet}
                  full={tracked.full}
                  remove={tracked.toggle}
                />
              )}

              {data && isScreenerPage && !showWallets && (
                <>
                  {!emptyList && (
                    <Stats
                      rows={rows}
                      watch={isWatch}
                      onSelectCategory={setCategory}
                    />
                  )}
                  {market &&
                    (page === "Landscape" ? (
                      rows.length > 0 && (
                        <LandscapeTab
                          rows={rows}
                          timestamp={data.timestamp}
                          oddsFormat={oddsFormat}
                          open={open}
                        />
                      )
                    ) : (
                      <div className="split">
                        <MarketPanel
                          {...panel(market)}
                          rows={rows}
                          sample={sample && marketIds.has(market.id)}
                          paused={!!(detailId || walletInspect)}
                          choose={choose}
                          setCompareId={(id) => {
                            // The comparison keeps its main market when quotes change.
                            if (id) setChosen(market.id);
                            setCompareId(id);
                          }}
                          open={() => open(market)}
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
                                setCatalog(text.trim());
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
                              onClick={() => setCatalog(text.trim())}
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
                          onExport={rows.length ? exportRows : undefined}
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
                      order={order}
                      setOrder={setOrder}
                      shortcuts={shortcuts}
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
                              onClick={() => setCatalog(text.trim())}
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
                <br />
                Unofficial project. Not financial advice.
              </span>
              <span>
                {isScreenerPage && !showWallets && source.length
                  ? `${rows.length} of ${source.length} markets · `
                  : ""}
                All times UTC · <kbd>{paletteKeys}</kbd> commands
              </span>
            </footer>
          </>
        )}
      </main>
      {catalog !== null && (
        <Catalog
          initial={catalog}
          oddsFormat={oddsFormat}
          close={() => setCatalog(null)}
          open={(m) => {
            setCatalog(null);
            open(m);
          }}
        />
      )}

      {palette && data && (
        <CommandPalette
          markets={available}
          oddsFormat={oddsFormat}
          light={light}
          sample={sample}
          onNavigate={navigate}
          onOpenMarket={open}
          onSelectPreset={setPreset}
          onSearchCatalog={setCatalog}
          onToggleTheme={() => toggleTheme()}
          onCycleOdds={cycleOdds}
          shortcuts={shortcuts}
          onToggleShortcuts={toggleShortcuts}
          onExportCsv={rows.length ? exportRows : undefined}
          onInspectWallet={inspectWallet}
          close={() => setPalette(false)}
        />
      )}

      {detailId && (
        <Modal wide label="Market details" close={close}>
          {active ? (
            <MarketPanel
              key={active.id}
              {...panel(active)}
              rows={available}
              sample={sample && marketIds.has(active.id)}
              paused={!!walletInspect}
              choose={open}
              close={close}
            />
          ) : (
            <div className="dialog-heading">
              <h2>
                {detailQuery?.isPending || !settled
                  ? "Loading market…"
                  : detailFailed || !data
                    ? "Unable to load market"
                    : "Market closed or unavailable"}
              </h2>
              {(detailFailed || (!data && !detailQuery)) && settled && (
                <button
                  className="control"
                  disabled={(detailQuery ?? overview).isFetching}
                  onClick={() => (detailQuery ?? overview).refetch()}
                >
                  Retry market
                </button>
              )}
              <Close close={close} />
            </div>
          )}
        </Modal>
      )}

      {/* A profile always opens above the market it was reached from. */}
      {walletInspect && (
        <WalletDialog
          key={walletInspect.wallet}
          selection={walletInspect}
          remember={recentTraders.remember}
          oddsFormat={oddsFormat}
          tracked={tracked.ids.has(walletInspect.wallet)}
          trackingFull={tracked.full}
          toggleTracked={tracked.toggle}
          byCondition={byCondition}
          openMarket={open}
          close={close}
        />
      )}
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
