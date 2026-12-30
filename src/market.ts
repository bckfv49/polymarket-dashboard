export interface Market {
  id: string;
  question: string;
  image: string;
  event: string;
  category: string;
  rules: string;
  outcomes: [string, string];
  probability: number;
  bid?: number | null;
  ask?: number | null;
  volume: number;
  volume24h: number;
  volume7d?: number;
  liquidity: number;
  change1h?: number | null;
  change24h: number | null;
  change7d: number | null;
  negRisk?: boolean;
  token?: string | null;
  condition?: string;
  end: number | null;
  /** When this row was read, for markets loaded outside the overview. */
  asOf?: number;
}

export type Point = [seconds: number, price: number];

export interface Overview {
  timestamp: number;
  partial?: boolean;
  markets: Market[];
  source: "live" | "sample" | "cached";
}

export type Sort =
  | "question"
  | "probability"
  | "change1h"
  | "change24h"
  | "volume"
  | "volume24h"
  | "velocity"
  | "spread"
  | "liquidity"
  | "end"
  | "conviction";

export type Range = 1 | 7 | 30;
export type OddsFormat = "pct" | "cents" | "dec" | "us";
export type ScreenerPreset =
  "" | "surge" | "contested" | "tight" | "closing" | "multi";

export const day = 86400;
export const defaults = {
  volume: 100000,
  min: 2,
  max: 98,
  liquidity: 0,
  days: 0,
};
export const unlimited = { volume: 0, min: 0, max: 100, liquidity: 0, days: 0 };
export type Filters = typeof defaults;

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
const wholeCurrency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});

export const money = (value: number) =>
  (value < 0 ? "−$" : "$") + compact.format(Math.abs(value));
export const dollars = (value: number) => currency.format(value);
export const wholeDollars = (value: number) => wholeCurrency.format(value);

const percentages = Array.from(
  { length: 4 },
  (_, maximumFractionDigits) =>
    new Intl.NumberFormat("en-US", { maximumFractionDigits }),
);

export const pct = (p: number, digits = 1) => {
  const num = p * 100;
  if (digits === 1 && num > 0 && num < 0.1) return "<0.1%";
  if (digits === 1 && num > 99.9 && num < 100) return ">99.9%";
  const formatter =
    percentages[digits] ??
    new Intl.NumberFormat("en-US", { maximumFractionDigits: digits });
  return formatter.format(num) + "%";
};

export const formatOdds = (p: number, format: OddsFormat = "pct") => {
  if (format === "pct") return pct(p);
  if (format === "cents") {
    const c = p * 100;
    return Number(c.toFixed(1)) + "¢";
  }
  if (format === "dec") {
    if (p <= 0.001) return ">999x";
    if (p >= 0.999) return "1.00x";
    return (1 / p).toFixed(p < 0.1 ? 1 : 2) + "x";
  }
  if (p <= 0.001 || p >= 0.999) return "—";
  if (p >= 0.5) {
    return "−" + Math.round((p / (1 - p)) * 100);
  }
  return "+" + Math.round(((1 - p) / p) * 100);
};

export function delta(n: number | null) {
  if (n === null) return "—";
  const value = Number((Math.abs(n) * 100).toFixed(2));
  if (value === 0) return "0 pp";
  return (n > 0 ? "+" : n < 0 ? "−" : "") + value + " pp";
}

const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const fullDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
export const date = (seconds: number | null, year = false) =>
  seconds === null ? "—" : (year ? fullDate : shortDate).format(seconds * 1000);

export const clock = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(11, 19);

export function relativeTime(seconds: number, now = Date.now() / 1000) {
  const diff = Math.max(0, Math.floor(now - seconds));
  if (diff < 60) return diff + "s";
  if (diff < 3600) return Math.floor(diff / 60) + "m";
  if (diff < day) return Math.floor(diff / 3600) + "h";
  return Math.floor(diff / day) + "d";
}

export const hasEnded = (end: number | null, now = Date.now() / 1000) =>
  end !== null && end <= now;

/** A listed market past its end date has not been resolved by Polymarket yet. */
export function endStatus(end: number | null, now = Date.now() / 1000) {
  if (end === null) return "";
  if (hasEnded(end, now))
    return `Ended ${relativeTime(end, now)} ago · Awaiting resolution`;
  const days = Math.ceil((end - now) / day);
  return days === 1 ? "Closes within a day" : `${days} days to close`;
}

export function shortWallet(address: string) {
  if (!address || address.length < 12) return address;
  return address.slice(0, 6) + "…" + address.slice(-4);
}

export const median = (rows: Market[]) => {
  const sorted = rows.map((r) => r.probability).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};

export function spreadCents(m: Market): number | null {
  if (
    m.bid == null ||
    m.ask == null ||
    m.bid <= 0 ||
    m.ask >= 1 ||
    m.ask < m.bid
  )
    return null;
  return Number(((m.ask - m.bid) * 100).toFixed(2));
}

export function velocity(m: Market): number | null {
  const vol7d = m.volume7d ?? 0;
  if (vol7d <= 0 || m.volume24h <= 0) return null;
  // Exclude markets whose entire history is basically the last 24 hours.
  if (m.volume <= m.volume24h * 1.15) return null;
  const dailyAvg = vol7d / 7;
  if (dailyAvg <= 0) return null;
  return Number((m.volume24h / dailyAvg).toFixed(2));
}

function matchesLower(m: Market, needle: string) {
  if (!needle) return true;
  return (
    m.question.toLowerCase().includes(needle) ||
    m.category.toLowerCase().includes(needle) ||
    m.event.toLowerCase().includes(needle) ||
    m.outcomes[0].toLowerCase().includes(needle) ||
    m.outcomes[1].toLowerCase().includes(needle)
  );
}

export function matches(m: Market, search: string) {
  return matchesLower(m, search.trim().toLowerCase());
}

export function applyPreset(
  rows: Market[],
  preset: ScreenerPreset,
  timestamp = Date.now() / 1000,
) {
  if (!preset) return rows;
  if (preset === "surge")
    return rows.filter(
      (m) => (velocity(m) ?? 0) >= 1.5 && m.volume24h >= 10000,
    );
  if (preset === "contested")
    return rows.filter((m) => m.probability >= 0.35 && m.probability <= 0.65);
  if (preset === "tight")
    return rows.filter((m) => {
      const s = spreadCents(m);
      return s !== null && s <= 1.0;
    });
  if (preset === "closing")
    return rows.filter(
      (m) =>
        m.end !== null && m.end >= timestamp && m.end <= timestamp + day * 7,
    );
  if (preset === "multi") {
    const counts = new Map<string, number>();
    for (const m of rows) {
      if (m.event) counts.set(m.event, (counts.get(m.event) ?? 0) + 1);
    }
    return rows.filter(
      (m) => Boolean(m.event) && (counts.get(m.event) ?? 0) >= 2,
    );
  }
  return rows;
}

export function filterMarkets(
  rows: Market[],
  f: Filters,
  search: string,
  category: string,
  timestamp = Date.now() / 1000,
) {
  const needle = search.trim().toLowerCase();
  const minP = f.min / 100;
  const maxP = f.max / 100;
  const maxEnd = f.days ? timestamp + day * f.days : 0;
  return rows.filter(
    (m) =>
      (!category || m.category === category) &&
      m.volume >= f.volume &&
      m.liquidity >= f.liquidity &&
      m.probability >= minP &&
      m.probability <= maxP &&
      (!f.days || (m.end !== null && m.end >= timestamp && m.end <= maxEnd)) &&
      matchesLower(m, needle),
  );
}

export function rank(rows: Market[], sort: Sort, desc: boolean) {
  const value = (m: Market) => {
    if (sort === "conviction") return Math.abs(m.probability - 0.5);
    if (sort === "velocity") return velocity(m);
    if (sort === "spread") return spreadCents(m);
    if (sort === "change1h") return m.change1h ?? null;
    return m[sort];
  };
  const keyed = rows.map((m) => [m, value(m)] as const);
  const dir = desc ? -1 : 1;
  keyed.sort(([, x], [, y]) => {
    if (x === null || y === null)
      return Number(x === null) - Number(y === null);
    return (
      dir * (typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y))
    );
  });
  return keyed.map(([m]) => m);
}

export function movers(rows: Market[], key: "change24h" | "change7d") {
  const events = new Set<string>();
  return rows
    .filter((m) => m[key] != null && m[key] !== 0)
    .sort((a, b) => Math.abs(b[key]!) - Math.abs(a[key]!))
    .filter((m) => {
      const event = m.event || m.id;
      if (events.has(event)) return false;
      events.add(event);
      return true;
    })
    .slice(0, 5);
}

export function surgeMovers(rows: Market[]) {
  const events = new Set<string>();
  return rows
    .map((m) => ({ m, v: velocity(m) }))
    .filter(
      (item): item is { m: Market; v: number } =>
        item.v !== null && item.v >= 1.25 && item.m.volume24h >= 5000,
    )
    .sort((a, b) => b.v - a.v)
    .filter(({ m }) => {
      const event = m.event || m.id;
      if (events.has(event)) return false;
      events.add(event);
      return true;
    })
    .slice(0, 5);
}

export interface EventCluster {
  event: string;
  label: string;
  category: string;
  count: number;
  probSum: number | null;
  volume24h: number;
  topMarket: Market;
  markets: Market[];
}

export function eventClusters(rows: Market[]): EventCluster[] {
  const groups = new Map<string, Market[]>();
  for (const m of rows) {
    if (!m.event) continue;
    const list = groups.get(m.event);
    if (list) list.push(m);
    else groups.set(m.event, [m]);
  }
  const clusters: EventCluster[] = [];
  for (const [event, items] of groups) {
    if (items.length < 2) continue;
    const sorted = [...items].sort((a, b) => b.probability - a.probability);
    const probSum = sorted.every((m) => m.negRisk === true)
      ? sorted.reduce((sum, m) => sum + m.probability, 0)
      : null;
    const volume24h = sorted.reduce((sum, m) => sum + m.volume24h, 0);
    const label = event
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
    clusters.push({
      event,
      label,
      category: sorted[0].category,
      count: sorted.length,
      probSum,
      volume24h,
      topMarket: sorted[0],
      markets: sorted,
    });
  }
  return clusters.sort((a, b) => b.volume24h - a.volume24h);
}

export interface ExecutionSim {
  filledUsd: number;
  unfilledUsd: number;
  filledShares: number;
  unfilledShares: number;
  avgPrice: number;
  bestPrice: number;
  worstPrice: number;
  impactPp: number;
  maxPayout: number;
  roiPct: number;
  levelsConsumed: number;
}

export function simulateExecution(
  levels: [number, number][],
  amount: number,
  side: "buy" | "sell",
): ExecutionSim | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (side === "sell" && (amount < 10 || amount > 1_000_000)) return null;
  const ordered = levels
    .filter(
      ([price, size]) =>
        price > 0 && price <= 1 && Number.isFinite(size) && size > 0,
    )
    .sort(([a], [b]) => (side === "buy" ? a - b : b - a));
  if (!ordered.length) return null;
  let remaining = amount;
  let filledUsd = 0;
  let filledShares = 0;
  let worstPrice = ordered[0][0];
  let levelsConsumed = 0;

  for (const [price, size] of ordered) {
    if (remaining <= 1e-6) break;
    const fill = Math.min(remaining, side === "buy" ? price * size : size);
    filledUsd += side === "buy" ? fill : fill * price;
    filledShares += side === "buy" ? fill / price : fill;
    remaining -= fill;
    worstPrice = price;
    levelsConsumed += 1;
  }

  if (filledShares <= 0 || filledUsd <= 0) return null;
  const avgPrice = filledUsd / filledShares;
  const bestPrice = ordered[0][0];
  const impactPp = Number((Math.abs(avgPrice - bestPrice) * 100).toFixed(2));
  const maxPayout = side === "buy" ? filledShares : filledUsd;
  const roiPct =
    side === "buy"
      ? Number((((filledShares - filledUsd) / filledUsd) * 100).toFixed(1))
      : 0;
  return {
    filledUsd: Number(filledUsd.toFixed(2)),
    unfilledUsd: side === "buy" ? Number(remaining.toFixed(2)) : 0,
    filledShares: Number(filledShares.toFixed(2)),
    unfilledShares: side === "sell" ? Number(remaining.toFixed(2)) : 0,
    avgPrice,
    bestPrice,
    worstPrice,
    impactPp,
    maxPayout: Number(maxPayout.toFixed(2)),
    roiPct,
    levelsConsumed,
  };
}

export interface KellyResult {
  /** The best bid is above the best ask, so neither price can be trusted. */
  crossed: boolean;
  side: "Yes" | "No" | "Pass" | "Unavailable";
  yesPrice: number | null;
  noPrice: number | null;
  entryPrice: number | null;
  edgePp: number;
  evPct: number;
  fullKellyPct: number;
  halfKellyPct: number;
  quarterKellyPct: number;
  stakeFull: number;
  stakeHalf: number;
  stakeQuarter: number;
  expectedProfitHalf: number;
  maxProfitHalf: number;
}

export function kellyMetrics(
  { bid, ask }: Pick<Market, "bid" | "ask">,
  fairProb: number,
  bankroll: number,
): KellyResult {
  const f = Math.min(1, Math.max(0, fairProb));
  const bank = Math.max(0, bankroll);
  const crossed = bid != null && ask != null && bid > ask;
  const yesPrice = !crossed && ask != null && ask > 0 && ask < 1 ? ask : null;
  const noPrice =
    !crossed && bid != null && bid > 0 && bid < 1 ? 1 - bid : null;
  const buyYes = yesPrice !== null && f > yesPrice;
  const price = buyYes ? yesPrice : bid != null && f < bid ? noPrice : null;
  if (price === null) {
    return {
      crossed,
      side: yesPrice === null || noPrice === null ? "Unavailable" : "Pass",
      yesPrice,
      noPrice,
      entryPrice: null,
      edgePp: 0,
      evPct: 0,
      fullKellyPct: 0,
      halfKellyPct: 0,
      quarterKellyPct: 0,
      stakeFull: 0,
      stakeHalf: 0,
      stakeQuarter: 0,
      expectedProfitHalf: 0,
      maxProfitHalf: 0,
    };
  }
  const winProb = buyYes ? f : 1 - f;
  const netOdds = (1 - price) / price;
  const evPct = (winProb / price - 1) * 100;
  const fullKelly = Math.max(0, (winProb - price) / (1 - price));
  const halfKelly = fullKelly / 2;
  const quarterKelly = fullKelly / 4;
  const stakeHalf = bank * halfKelly;
  return {
    crossed,
    side: buyYes ? "Yes" : "No",
    yesPrice,
    noPrice,
    entryPrice: price,
    edgePp: Number(((winProb - price) * 100).toFixed(2)),
    evPct: Number(evPct.toFixed(1)),
    fullKellyPct: Number((fullKelly * 100).toFixed(1)),
    halfKellyPct: Number((halfKelly * 100).toFixed(1)),
    quarterKellyPct: Number((quarterKelly * 100).toFixed(1)),
    stakeFull: Number((bank * fullKelly).toFixed(2)),
    stakeHalf: Number(stakeHalf.toFixed(2)),
    stakeQuarter: Number((bank * quarterKelly).toFixed(2)),
    expectedProfitHalf: Number(((stakeHalf * evPct) / 100).toFixed(2)),
    maxProfitHalf: Number((stakeHalf * netOdds).toFixed(2)),
  };
}

export function focusMarket(rows: Market[]) {
  let best = rows[0];
  let score = -1;
  for (const m of rows) {
    if (m.probability < 0.15 || m.probability > 0.85) continue;
    const movement = Math.abs(m.change24h ?? 0) * m.volume;
    if (movement > score) {
      best = m;
      score = movement;
    }
  }
  return best;
}

export function closestPoint<T>(
  rows: T[],
  target: number,
  position: (point: T) => number,
) {
  let first = 0;
  let last = rows.length - 1;
  while (first < last) {
    const mid = Math.floor((first + last) / 2);
    const boundary = (position(rows[mid]) + position(rows[mid + 1])) / 2;
    if (target < boundary) last = mid;
    else first = mid + 1;
  }
  return rows.length ? first : -1;
}

export function windowPoints(points: Point[], range: Range, end: number) {
  return points.filter(([t]) => t >= end - day * range && t <= end);
}

const minuteStep = 300;
const hourStep = 3600;

/** Spacing of the feed's readings. Only the live day view has five-minute ones. */
export const rangeStep = (range: Range, sample: boolean) =>
  range === 1 && !sample ? minuteStep : hourStep;

/** Typical spacing between observations, so gaps in a sparse series don't widen it. */
export function seriesStep(points: Point[]) {
  const gaps = points
    .slice(1)
    .map(([t], i) => t - points[i][0])
    .sort((a, b) => a - b);
  const typical = gaps[Math.floor((gaps.length - 1) / 2)] ?? 0;
  return Math.min(day, Math.max(minuteStep, typical));
}

export interface SeriesOverlap {
  from: number;
  to: number;
  /** Observations further apart than this describe different moments. */
  tolerance: number;
}

export function seriesOverlap(
  a: Point[],
  b: Point[],
  resolution: number,
): SeriesOverlap | null {
  if (!a.length || !b.length) return null;
  const from = Math.max(a[0][0], b[0][0]);
  const to = Math.min(a.at(-1)![0], b.at(-1)![0]);
  if (from > to) return null;
  const spacing = Math.max(seriesStep(a), seriesStep(b));
  return { from, to, tolerance: Math.min(resolution, spacing) };
}

export function pointNear(points: Point[], time: number, tolerance: number) {
  const hit = points[closestPoint(points, time, ([t]) => t)];
  return hit && Math.abs(hit[0] - time) <= tolerance ? hit : null;
}

/**
 * The newest prices of both series inside the shared period. A common moment
 * wins over a later pair that is only close in time.
 */
export function latestPair(
  a: Point[],
  b: Point[],
  { from, to, tolerance }: SeriesOverlap,
): [Point, Point] | null {
  const inside = ([t]: Point) => t >= from && t <= to;
  const others = b.filter(inside);
  let newest: [Point, Point] | null = null;
  for (const point of a.filter(inside).reverse()) {
    if (newest && newest[0][0] - point[0] > tolerance) break;
    const match = pointNear(others, point[0], tolerance);
    if (match && match[0] === point[0]) return [point, match];
    if (match) newest ??= [point, match];
  }
  return newest;
}

export function csv(rows: (string | number | null)[][]) {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          let text = String(cell ?? "");
          if (typeof cell === "string" && /^\s*[=+@-]/.test(cell))
            text = "'" + text;
          return '"' + text.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
}

export function download(name: string, rows: (string | number | null)[][]) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([csv(rows)], { type: "text/csv;charset=utf-8" }),
  );
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Compute bounds in whole tenths of a percentage point. Rounding a floating
// step count down (e.g. 5.999...) can otherwise cut off an extremum.
export function ticks(values: number[]) {
  let loRaw = Infinity;
  let hiRaw = -Infinity;
  for (const v of values) {
    if (v < loRaw) loRaw = v;
    if (v > hiRaw) hiRaw = v;
  }
  const min = Math.floor(loRaw * 1000),
    max = Math.ceil(hiRaw * 1000);
  const step =
    [1, 2, 5, 10, 20, 25, 50, 100, 200, 250].find((n) => n * 5 >= max - min) ??
    250;
  const bottom = Math.floor(min / step) * step;
  const count = (Math.ceil(max / step) * step - bottom) / step;
  const size = Math.max(4, count);
  const lo = Math.max(
    0,
    Math.min(
      1000 - size * step,
      bottom - Math.floor((size - count) / 2) * step,
    ),
  );
  return Array.from({ length: size + 1 }, (_, i) => (lo + i * step) / 1000);
}

export {
  analyzeTrader,
  buildDailyFeeStats,
  dailyFeeExport,
  feeLedger,
  formatHoldTime,
  openTotals,
  percentageParts,
  runningNet,
  type DailyFeePointInput,
  type DailyFeeRow,
  type FeeAttributionInput,
  type FeeRewardsSummary,
  type TraderAnalytics,
  type TraderAnalyticsInput,
} from "./traderAnalytics.ts";
