import {
  defaults,
  unlimited,
  type Filters,
  type Range,
  type ScreenerPreset,
  type Sort,
} from "./market.ts";

export const pages = [
  "Markets",
  "Flow",
  "Traders",
  "Landscape",
  "Watchlist",
] as const;
export type Page = (typeof pages)[number];

export const categories = [
  "Politics",
  "Crypto",
  "Sports",
  "Tech",
  "Economy",
  "Culture",
  "Other",
];

export type TableOrder = { sort: Sort; desc: boolean; size: number };
export type WatchView = "markets" | "wallets";

export interface ViewState {
  text: string;
  category: string;
  preset: ScreenerPreset;
  filters: Filters;
  order: TableOrder;
  watchView: WatchView;
  range: Range;
  /** ID of the market picked for the panel. Empty while the panel picks one itself. */
  market: string;
  /** ID of the market drawn over the open one. */
  compare: string;
}

export const pageSizes = [10, 15, 20, 30];
export const defaultOrder: TableOrder = {
  sort: "volume24h",
  desc: true,
  size: 15,
};
/** Text, closing dates and spreads read naturally from the lowest value. */
export const naturalDesc = (sort: Sort) =>
  sort !== "question" && sort !== "end" && sort !== "spread";

const sorts: Sort[] = [
  "question",
  "probability",
  "change24h",
  "volume24h",
  "volume",
  "liquidity",
  "end",
];
const presets: ScreenerPreset[] = [
  "surge",
  "contested",
  "tight",
  "closing",
  "multi",
];
const ranges: Record<string, Range> = { "24H": 1, "7D": 7, "30D": 30 };
const filterKeys = ["volume", "min", "max", "liquidity", "days"] as const;

export const marketIdRe = /^\d{1,20}$/;
export const walletRe = /^0x[0-9a-f]{40}$/i;
export const conditionRe = /^0x[0-9a-f]{64}$/i;

export const isScreener = (page: Page) =>
  page === "Markets" || page === "Landscape" || page === "Watchlist";

export function validFilters(f: Partial<Filters> | null): f is Filters {
  return (
    !!f &&
    filterKeys.every((key) => Number.isFinite(f[key]) && f[key]! >= 0) &&
    f.min! <= f.max! &&
    f.max! <= 100
  );
}

const sameFilters = (a: Filters, b: Filters) =>
  filterKeys.every((key) => a[key] === b[key]);

export function pageOf(params: URLSearchParams): Page {
  const tab = params.get("tab")?.toLowerCase();
  return pages.find((name) => name.toLowerCase() === tab) ?? "Markets";
}

export function walletOf(params: URLSearchParams) {
  const wallet = params.get("wallet") ?? "";
  return walletRe.test(wallet) ? wallet.toLowerCase() : "";
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[]) {
  return allowed.find((item) => item === value);
}

/** Unknown or damaged values fall back to defaults instead of breaking the page. */
export function readView(params: URLSearchParams, startup: Filters): ViewState {
  const watch = pageOf(params) === "Watchlist";
  const base = watch ? unlimited : startup;
  let filters = base;
  if (filterKeys.some((key) => params.has(key))) {
    const complete = watch ? unlimited : defaults;
    const read = Object.fromEntries(
      filterKeys.map((key) => {
        const raw = params.get(key);
        return [key, raw === null ? complete[key] : raw ? Number(raw) : NaN];
      }),
    ) as Filters;
    if (validFilters(read)) filters = read;
  }
  const sort = oneOf(params.get("sort"), sorts) ?? defaultOrder.sort;
  const dir = params.get("dir");
  const size = Number(params.get("rows"));
  const id = (key: string) => {
    const value = params.get(key) ?? "";
    return marketIdRe.test(value) ? value : "";
  };
  return {
    text: (params.get("q") ?? "").slice(0, 80),
    category: oneOf(params.get("category"), categories) ?? "",
    preset: oneOf(params.get("preset"), presets) ?? "",
    filters,
    order: {
      sort,
      desc: dir === "asc" ? false : dir === "desc" ? true : naturalDesc(sort),
      size: pageSizes.includes(size) ? size : defaultOrder.size,
    },
    watchView: params.get("view") === "wallets" ? "wallets" : "markets",
    range: ranges[(params.get("range") ?? "").toUpperCase()] ?? 7,
    market: id("market"),
    compare: id("compare"),
  };
}

/** Projects the view onto the query string. Default values keep the URL clean. */
export function writeView(
  params: URLSearchParams,
  view: ViewState,
  { startup, chart }: { startup: Filters; chart: boolean },
) {
  const page = pageOf(params);
  const screener = isScreener(page);
  const put = (key: string, value: string | number | false) => {
    if (value === false || value === "") params.delete(key);
    else if (params.get(key) !== String(value)) params.set(key, String(value));
  };
  const { order, filters } = view;
  put("q", screener && view.text.trim());
  put("category", screener && view.category);
  put("preset", screener && view.preset);
  // Startup filters live in this browser only, so a link has to spell them out.
  const base = page === "Watchlist" ? unlimited : defaults;
  const plain =
    sameFilters(filters, base) &&
    (page === "Watchlist" || sameFilters(startup, base));
  for (const key of filterKeys) put(key, screener && !plain && filters[key]);
  const table = screener && page !== "Landscape";
  put("sort", table && order.sort !== defaultOrder.sort && order.sort);
  put(
    "dir",
    table &&
      order.desc !== naturalDesc(order.sort) &&
      (order.desc ? "desc" : "asc"),
  );
  put("rows", table && order.size !== defaultOrder.size && order.size);
  put(
    "view",
    page === "Watchlist" && view.watchView === "wallets" && "wallets",
  );
  put("range", chart && view.range !== 7 && (view.range === 1 ? "24H" : "30D"));
  put("market", chart && table && view.market);
  put("compare", chart && view.compare);
}

/** Removes everything that belongs to the tab being left. */
export function clearView(params: URLSearchParams) {
  for (const key of [
    "q",
    "category",
    "preset",
    ...filterKeys,
    "sort",
    "dir",
    "rows",
    "view",
    "range",
    "market",
    "compare",
    "wallet",
  ])
    params.delete(key);
}
