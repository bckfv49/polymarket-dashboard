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

export function matches(m: Market, search: string) {
  if (!search.trim()) return true;
  return [m.question, m.category, m.event, ...m.outcomes]
    .join(" ")
    .toLowerCase()
    .includes(search.trim().toLowerCase());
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
  return rows.filter(
    (m) =>
      (!category || m.category === category) &&
      matches(m, search) &&
      m.volume >= f.volume &&
      m.liquidity >= f.liquidity &&
      (!f.days ||
        (m.end !== null &&
          m.end >= timestamp &&
          m.end <= timestamp + day * f.days)) &&
      m.probability >= f.min / 100 &&
      m.probability <= f.max / 100,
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
  return [...rows].sort((a, b) => {
    const x = value(a),
      y = value(b);
    if (x === null || y === null)
      return Number(x === null) - Number(y === null);
    return (
      (desc ? -1 : 1) *
      (typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y))
    );
  });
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
  probSum: number;
  overround: number;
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
    const probSum = sorted.reduce((sum, m) => sum + m.probability, 0);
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
      overround: probSum - 1,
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
  usdBudget: number,
  side: "buy" | "sell",
): ExecutionSim | null {
  if (!Number.isFinite(usdBudget) || usdBudget <= 0) return null;
  const ordered = levels
    .filter(
      ([price, size]) =>
        price > 0 && price <= 1 && Number.isFinite(size) && size > 0,
    )
    .sort(([a], [b]) => (side === "buy" ? a - b : b - a));
  if (!ordered.length) return null;
  let remaining = usdBudget;
  let filledUsd = 0;
  let filledShares = 0;
  let worstPrice = ordered[0][0];
  let levelsConsumed = 0;

  for (const [price, size] of ordered) {
    if (remaining <= 1e-6) break;
    const levelUsd = price * size;
    const spend = Math.min(remaining, levelUsd);
    const shares = spend / price;
    filledUsd += spend;
    filledShares += shares;
    remaining -= spend;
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
    unfilledUsd: Number(Math.max(0, remaining).toFixed(2)),
    filledShares: Number(filledShares.toFixed(2)),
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
  side: "Yes" | "No" | "Pass";
  entryPrice: number;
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
  marketProb: number,
  fairProb: number,
  bankroll: number,
): KellyResult {
  const m = Math.min(0.999, Math.max(0.001, marketProb));
  const f = Math.min(0.999, Math.max(0.001, fairProb));
  const bank = Math.max(0, bankroll);
  const diff = f - m;
  if (Math.abs(diff) < 0.002) {
    return {
      side: "Pass",
      entryPrice: m,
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
  const buyYes = diff > 0;
  const winProb = buyYes ? f : 1 - f;
  const price = buyYes ? m : 1 - m;
  const netOdds = (1 - price) / price;
  const evPct = (winProb / price - 1) * 100;
  const fullKelly = Math.max(0, (winProb - price) / (1 - price));
  const halfKelly = fullKelly / 2;
  const quarterKelly = fullKelly / 4;
  const stakeHalf = bank * halfKelly;
  return {
    side: buyYes ? "Yes" : "No",
    entryPrice: price,
    edgePp: Number((Math.abs(diff) * 100).toFixed(2)),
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
  const min = Math.floor(Math.min(...values) * 1000),
    max = Math.ceil(Math.max(...values) * 1000);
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

export function formatHoldTime(hours: number | null) {
  if (hours === null || !Number.isFinite(hours) || hours < 0) return "—";
  if (hours < 1) return Math.max(1, Math.round(hours * 60)) + "m";
  if (hours < 48) return hours.toFixed(1) + "h";
  return (hours / 24).toFixed(1) + "d";
}

export interface TraderAnalyticsInput {
  joinDate: number | null;
  takerTierName: string;
  attribution: {
    economicPnl: number;
    feesPaid: number;
    makerRebate: number;
    walletIncome: number;
    volumeUsdc: number;
    tradeCount: number;
  };
  balances: { totalCash: number } | null;
  cashflowSummary: {
    totalDeposited: number;
    totalWithdrawn: number;
    netDeposited: number;
    houseMoney: boolean;
    truncated?: boolean;
    unavailable?: boolean;
  };
  equityCurve: { timestamp: number; economicPnl: number }[];
  historyUnavailable?: boolean;
  openValue?: number | null;
  openUnavailable?: boolean;
  openTruncated?: boolean;
  closedUnavailable?: boolean;
  openPositions: {
    value: number;
    avgPrice: number;
    pnl: number;
    cost: number;
  }[];
  closedPositions: {
    avgPrice: number;
    pnl: number;
    firstEntryAt?: number;
    lastEventAt?: number;
  }[];
}

export interface TraderAnalytics {
  edgeScore: number;
  openValue: number;
  totalEquity: number;
  cashSharePct: number | null;
  cashOnCashRoiPct: number | null;
  winRatePct: number | null;
  wins: number;
  losses: number;
  profitFactor: number | null;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number | null;
  maxDrawdownUsd: number;
  peakEquity: number;
  currentDrawdownUsd: number;
  profitableDaysPct: number | null;
  avgEntryPrice: number | null;
  longshotPct: number;
  midPct: number;
  favoritePct: number;
  medianHoldHours: number | null;
  netFeeDelta: number;
  accountAgeDays: number | null;
  tags: string[];
}

// A UTC midnight snapshot closes the preceding day. Keep the final reading
// before taking differences so partial snapshots do not count as extra days.
function dailySnapshots<T extends { timestamp: number }>(points: T[]) {
  const close = new Map<number, T>();
  for (const point of [...points].sort((a, b) => a.timestamp - b.timestamp)) {
    const dayTs = Math.max(0, Math.ceil(point.timestamp / day) - 1) * day;
    close.set(dayTs, point);
  }
  return [...close];
}

// Round cumulative boundaries so adjacent sections still add up to 100%.
export function percentageParts(parts: number[]) {
  const total = parts.reduce((sum, value) => sum + value, 0);
  if (total <= 0 || parts.some((value) => value < 0)) return parts.map(() => 0);
  let running = 0;
  let previous = 0;
  return parts.map((value) => {
    running += value;
    const end = Math.round((running / total) * 100);
    const width = end - previous;
    previous = end;
    return width;
  });
}

export function analyzeTrader(
  input: TraderAnalyticsInput,
  nowSec = Date.now() / 1000,
): TraderAnalytics {
  const open = input.openUnavailable ? [] : input.openPositions;
  const closed = input.closedUnavailable ? [] : input.closedPositions;
  const history = input.historyUnavailable ? [] : input.equityCurve;
  const openValue =
    input.openValue ?? open.reduce((sum, p) => sum + p.value, 0);
  const cash = input.balances?.totalCash ?? 0;
  const totalEquity = openValue + cash;
  const hasOpenValue =
    input.openValue != null || (!input.openUnavailable && !input.openTruncated);
  const cashSharePct =
    input.balances && hasOpenValue && totalEquity > 0
      ? Number(((cash / totalEquity) * 100).toFixed(1))
      : null;

  const {
    economicPnl,
    feesPaid,
    makerRebate,
    walletIncome,
    volumeUsdc,
    tradeCount,
  } = input.attribution;
  const dep = input.cashflowSummary.totalDeposited;
  const hasFundingHistory =
    !input.cashflowSummary.truncated && !input.cashflowSummary.unavailable;
  const houseMoney = hasFundingHistory && input.cashflowSummary.houseMoney;
  const cashOnCashRoiPct =
    dep > 0 && hasFundingHistory
      ? Number(((economicPnl / dep) * 100).toFixed(1))
      : null;

  // Closed position track record
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  const holdHours: number[] = [];

  for (const pos of closed) {
    if (pos.pnl > 0) {
      wins += 1;
      grossWin += pos.pnl;
    } else if (pos.pnl < 0) {
      losses += 1;
      grossLoss += Math.abs(pos.pnl);
    }
    if (
      pos.firstEntryAt &&
      pos.lastEventAt &&
      pos.lastEventAt > pos.firstEntryAt
    ) {
      holdHours.push((pos.lastEventAt - pos.firstEntryAt) / 3600);
    }
  }
  const closedDecided = wins + losses;
  const winRatePct =
    closedDecided > 0
      ? Number(((wins / closedDecided) * 100).toFixed(1))
      : null;
  const avgWin = wins > 0 ? grossWin / wins : 0;
  const avgLoss = losses > 0 ? grossLoss / losses : 0;
  const profitFactor =
    grossLoss > 0
      ? Number((grossWin / grossLoss).toFixed(2))
      : grossWin > 0
        ? Infinity
        : null;
  const payoffRatio =
    avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : null;

  holdHours.sort((a, b) => a - b);
  const mid = Math.floor(holdHours.length / 2);
  const medianHoldHours = holdHours.length
    ? (holdHours[mid] + holdHours[holdHours.length - 1 - mid]) / 2
    : null;

  // Entry price DNA across open + closed positions
  const entries = [
    ...open.map((p) => p.avgPrice),
    ...closed.map((p) => p.avgPrice),
  ].filter((p) => p > 0 && p < 1);
  const avgEntryPrice = entries.length
    ? entries.reduce((a, b) => a + b, 0) / entries.length
    : null;
  const longshots = entries.filter((p) => p < 0.25).length;
  const favorites = entries.filter((p) => p > 0.75).length;
  const [longshotPct, midPct, favoritePct] = percentageParts([
    longshots,
    entries.length - longshots - favorites,
    favorites,
  ]);

  // Equity curve peak, drawdown and daily win rate
  let peak = 0;
  let maxDd = 0;
  let upDays = 0;
  let activeDays = 0;
  const closes = dailySnapshots(history);
  for (const { economicPnl: value } of history) {
    peak = Math.max(peak, value);
    maxDd = Math.max(maxDd, peak - value);
  }
  for (const [i, [dayTs, point]] of closes.entries()) {
    const previous = closes[i - 1]?.[1];
    if (previous && previous.timestamp < dayTs) continue;
    const change = point.economicPnl - (previous?.economicPnl ?? 0);
    if (change !== 0) {
      activeDays += 1;
      if (change > 0) upDays += 1;
    }
  }
  const latestCurve = closes.at(-1)?.[1].economicPnl ?? economicPnl;
  const currentDrawdownUsd = Math.max(0, peak - latestCurve);
  const profitableDaysPct =
    activeDays >= 3 ? Number(((upDays / activeDays) * 100).toFixed(1)) : null;

  const netFeeDelta = Number((walletIncome + feesPaid).toFixed(2));
  const accountAgeDays =
    input.joinDate && input.joinDate > 0
      ? Math.max(1, Math.floor((nowSec - input.joinDate) / day))
      : null;

  // Edge score is capped at 100.
  let score = 20;
  if (economicPnl > 0) score += Math.min(25, Math.log10(economicPnl + 10) * 4);
  else if (economicPnl < 0)
    score -= Math.min(18, Math.log10(Math.abs(economicPnl) + 10) * 3);

  if (winRatePct !== null) score += ((winRatePct - 45) / 55) * 20;
  if (profitFactor !== null) score += Math.min(15, (profitFactor - 1) * 7);
  if (profitableDaysPct !== null) score += ((profitableDaysPct - 45) / 55) * 12;
  if (netFeeDelta > 0) score += 6;
  if (houseMoney) score += 6;
  if (tradeCount >= 50) score += 4;
  if (volumeUsdc > 0 && economicPnl / volumeUsdc > 0.05) score += 4;
  const edgeScore = Math.max(0, Math.min(100, Math.round(score)));

  // Behavioral badges
  const tags: string[] = [];
  if (houseMoney) tags.push("House money");
  if (input.takerTierName) tags.push(input.takerTierName + " tier");
  if (makerRebate >= 1000) tags.push("Market maker");
  if (netFeeDelta > 0 && walletIncome >= 250) tags.push("Fee net positive");
  if (cash >= 25000 && (cashSharePct ?? 0) >= 30) tags.push("Dry powder");
  if (entries.length >= 5 && avgEntryPrice !== null) {
    if (avgEntryPrice < 0.28) tags.push("Longshot hunter");
    else if (avgEntryPrice > 0.72) tags.push("Favorite grinder");
  }
  if (medianHoldHours !== null && medianHoldHours < 6 && holdHours.length >= 5)
    tags.push("Fast scalper");
  if (accountAgeDays !== null && accountAgeDays <= 45 && dep >= 25000)
    tags.push("Fresh whale");

  return {
    edgeScore,
    openValue,
    totalEquity,
    cashSharePct,
    cashOnCashRoiPct,
    winRatePct,
    wins,
    losses,
    profitFactor,
    avgWin,
    avgLoss,
    payoffRatio,
    maxDrawdownUsd: Number(maxDd.toFixed(2)),
    peakEquity: Number(peak.toFixed(2)),
    currentDrawdownUsd: Number(currentDrawdownUsd.toFixed(2)),
    profitableDaysPct,
    avgEntryPrice,
    longshotPct,
    midPct,
    favoritePct,
    medianHoldHours,
    netFeeDelta,
    accountAgeDays,
    tags: tags.slice(0, 5),
  };
}

export interface DailyFeePointInput {
  timestamp: number;
  economicPnl: number;
  feesPaid: number;
  feesGross?: number;
  feesRefunded?: number;
  makerRebate?: number;
  takerRebate?: number;
  rewardIncome?: number;
  yieldIncome?: number;
  referralIncome?: number;
  walletIncome: number;
  volumeUsdc: number;
  tradeCount?: number;
}

export interface FeeAttributionInput {
  feesPaid: number;
  feesGross?: number;
  feesRefunded?: number;
  makerRebate: number;
  takerRebate: number;
  rewardIncome: number;
  yieldIncome: number;
  referralIncome: number;
  sponsoredIncome?: number;
  walletIncome: number;
  volumeUsdc: number;
  tradeCount: number;
}

export interface DailyFeeRow {
  dayTs: number;
  startTs: number;
  endTs: number;
  isPartialDay: boolean;
  feesBurned: number;
  feesGross: number;
  feesRefunded: number;
  makerRebate: number;
  takerRebate: number;
  lpReward: number;
  yieldIncome: number;
  referralIncome: number;
  totalIncentives: number;
  netFeeImpact: number;
  volumeUsdc: number;
  tradeCount: number;
  dailyPnl: number;
  effectiveFeeBps: number | null;
  cumFeesBurned: number;
  cumIncentives: number;
}

export function feeLedger(days: DailyFeeRow[]) {
  return days
    .filter(
      (d) =>
        d.feesBurned !== 0 ||
        d.feesGross !== 0 ||
        d.feesRefunded !== 0 ||
        d.totalIncentives !== 0 ||
        d.volumeUsdc !== 0 ||
        d.tradeCount !== 0,
    )
    .reverse();
}

export function dailyFeeExport(rows: DailyFeeRow[]) {
  return [
    [
      "Date UTC",
      "Net Fees Burned USDC",
      "Gross Fees USDC",
      "Fee Refunds USDC",
      "Maker Rebate",
      "Taker Rebate",
      "LP Rewards",
      "Yield",
      "Referral",
      "Total Incentives",
      "Net Fee Delta",
      "Volume USDC",
      "Trades",
      "Effective Fee Bps",
      "Daily PnL",
      "Day status",
      "Interval start UTC",
      "Interval end UTC",
    ],
    ...rows.map((d) => [
      new Date(d.dayTs * 1000).toISOString().slice(0, 10),
      d.feesBurned,
      d.feesGross,
      d.feesRefunded,
      d.makerRebate,
      d.takerRebate,
      d.lpReward,
      d.yieldIncome,
      d.referralIncome,
      d.totalIncentives,
      d.netFeeImpact,
      d.volumeUsdc,
      d.tradeCount,
      d.effectiveFeeBps,
      d.dailyPnl,
      d.startTs < d.dayTs ? "Grouped" : d.isPartialDay ? "Partial" : "Closed",
      new Date(d.startTs * 1000).toISOString(),
      new Date(d.endTs * 1000).toISOString(),
    ]),
  ];
}

export interface FeeRewardsSummary {
  days: DailyFeeRow[];
  totalBurned: number;
  totalGrossFees: number;
  totalRefunded: number;
  burned7d: number | null;
  burned30d: number | null;
  incentives7d: number | null;
  incentives30d: number | null;
  totalIncentives: number;
  netFeeImpact: number;
  feeRecoveryPct: number | null;
  effectiveFeeBps: number | null;
  grossFeeBps: number | null;
  activeFeeDays: number;
  groupedPeriods: number;
  avgBurnPerActiveDay: number;
  peakBurnDay: { dayTs: number; amount: number; volumeUsdc: number } | null;
  peakIncentiveDay: { dayTs: number; amount: number } | null;
  reconciledDiffUsd: number;
}

function round4(n: number) {
  return Math.round(n * 10000) / 10000;
}

function feeCents(amount: number) {
  return (
    Math.sign(amount) * Math.round(Math.round(Math.abs(amount) * 10000) / 100)
  );
}

function feeWindow(rows: DailyFeeRow[], length: number) {
  const last = rows.at(-1);
  if (!last) return null;
  const start = last.dayTs - (length - 1) * day;
  let burn = 0;
  let incentives = 0;
  for (let i = rows.length - 1; i >= 0 && rows[i].dayTs >= start; i--) {
    const row = rows[i];
    // A missing closing snapshot leaves no way to split this interval.
    if (row.startTs < start) return null;
    burn += row.feesBurned;
    incentives += row.totalIncentives;
  }
  return { burn: feeCents(burn) / 100, incentives: feeCents(incentives) / 100 };
}

export function buildDailyFeeStats(
  points: DailyFeePointInput[],
  attribution?: FeeAttributionInput,
): FeeRewardsSummary {
  const closes = dailySnapshots(points);
  const days: DailyFeeRow[] = [];

  for (let i = 0; i < closes.length; i++) {
    const [dayTs, pt] = closes[i];
    const prev = closes[i - 1]?.[1];
    const isMidnight = pt.timestamp % day === 0;
    const prevFeesPaid = prev?.feesPaid ?? 0;
    const prevFeesGross = prev ? (prev.feesGross ?? prev.feesPaid) : 0;
    const curFeesGross = pt.feesGross ?? pt.feesPaid;

    const feesBurned = -(pt.feesPaid - prevFeesPaid);
    const feesGross = -(curFeesGross - prevFeesGross);
    const feesRefunded = (pt.feesRefunded ?? 0) - (prev?.feesRefunded ?? 0);
    const makerRebate = (pt.makerRebate ?? 0) - (prev?.makerRebate ?? 0);
    const takerRebate = (pt.takerRebate ?? 0) - (prev?.takerRebate ?? 0);
    const lpReward = (pt.rewardIncome ?? 0) - (prev?.rewardIncome ?? 0);
    const yieldIncome = (pt.yieldIncome ?? 0) - (prev?.yieldIncome ?? 0);
    const referralIncome =
      (pt.referralIncome ?? 0) - (prev?.referralIncome ?? 0);
    const totalIncentives = pt.walletIncome - (prev?.walletIncome ?? 0);
    const volumeUsdc = pt.volumeUsdc - (prev?.volumeUsdc ?? 0);
    const tradeCount = (pt.tradeCount ?? 0) - (prev?.tradeCount ?? 0);
    const dailyPnl = pt.economicPnl - (prev?.economicPnl ?? 0);

    // Ignore an empty checkpoint before the first active day.
    if (
      i === 0 &&
      Math.abs(feesBurned) < 1e-6 &&
      Math.abs(feesGross) < 1e-6 &&
      Math.abs(feesRefunded) < 1e-6 &&
      Math.abs(totalIncentives) < 1e-6 &&
      Math.abs(volumeUsdc) < 1e-6 &&
      tradeCount === 0 &&
      Math.abs(dailyPnl) < 1e-6
    ) {
      continue;
    }

    const vol = Number(volumeUsdc.toFixed(2));
    const burn = round4(feesBurned);
    const inc = round4(totalIncentives);
    days.push({
      dayTs,
      startTs: prev?.timestamp ?? dayTs,
      endTs: pt.timestamp,
      isPartialDay: !isMidnight,
      feesBurned: burn,
      feesGross: round4(feesGross),
      feesRefunded: round4(feesRefunded),
      makerRebate: round4(makerRebate),
      takerRebate: round4(takerRebate),
      lpReward: round4(lpReward),
      yieldIncome: round4(yieldIncome),
      referralIncome: round4(referralIncome),
      totalIncentives: inc,
      netFeeImpact: round4(inc - burn),
      volumeUsdc: vol,
      tradeCount,
      dailyPnl: Number(dailyPnl.toFixed(2)),
      effectiveFeeBps:
        vol > 0 ? Number(((burn / vol) * 10000).toFixed(2)) : null,
      cumFeesBurned: round4(Math.max(0, -pt.feesPaid)),
      cumIncentives: round4(pt.walletIncome),
    });
  }

  const totals = attribution ?? closes.at(-1)?.[1];
  const sumBurned = days.reduce((sum, row) => sum + row.feesBurned, 0);
  const totalBurnedCents = Math.max(0, feeCents(-(totals?.feesPaid ?? 0)));
  const totalBurned = totalBurnedCents / 100;
  const totalGrossFees =
    Math.max(0, feeCents(-(totals?.feesGross ?? totals?.feesPaid ?? 0))) / 100;
  const totalRefunded = feeCents(totals?.feesRefunded ?? 0) / 100;
  const totalIncentives = feeCents(totals?.walletIncome ?? 0) / 100;
  const totalVolume = totals?.volumeUsdc ?? 0;

  const week = feeWindow(days, 7);
  const month = feeWindow(days, 30);
  let groupedPeriods = 0;
  let activeFeeDays = 0;
  let burnOnActiveDays = 0;
  let peakBurnDay: {
    dayTs: number;
    amount: number;
    volumeUsdc: number;
  } | null = null;
  let peakIncentiveDay: { dayTs: number; amount: number } | null = null;

  for (const r of days) {
    if (r.startTs < r.dayTs) {
      groupedPeriods++;
      continue;
    }
    if (r.feesBurned > 0) {
      burnOnActiveDays += r.feesBurned;
      activeFeeDays += 1;
    }
    if (r.feesBurned > (peakBurnDay?.amount ?? 0)) {
      peakBurnDay = {
        dayTs: r.dayTs,
        amount: r.feesBurned,
        volumeUsdc: r.volumeUsdc,
      };
    }
    if (r.totalIncentives > (peakIncentiveDay?.amount ?? 0)) {
      peakIncentiveDay = {
        dayTs: r.dayTs,
        amount: r.totalIncentives,
      };
    }
  }

  return {
    days,
    totalBurned,
    totalGrossFees,
    totalRefunded,
    burned7d: week?.burn ?? null,
    burned30d: month?.burn ?? null,
    incentives7d: week?.incentives ?? null,
    incentives30d: month?.incentives ?? null,
    totalIncentives,
    netFeeImpact: Number((totalIncentives - totalBurned).toFixed(2)),
    feeRecoveryPct:
      totalBurned > 0
        ? Number(((totalIncentives / totalBurned) * 100).toFixed(1))
        : null,
    effectiveFeeBps:
      totalVolume > 0
        ? Number(((totalBurned / totalVolume) * 10000).toFixed(2))
        : null,
    grossFeeBps:
      totalVolume > 0
        ? Number(((totalGrossFees / totalVolume) * 10000).toFixed(2))
        : null,
    activeFeeDays,
    groupedPeriods,
    avgBurnPerActiveDay:
      activeFeeDays > 0 ? round4(burnOnActiveDays / activeFeeDays) : 0,
    peakBurnDay,
    peakIncentiveDay,
    reconciledDiffUsd: Math.abs(feeCents(sumBurned) - totalBurnedCents) / 100,
  };
}
