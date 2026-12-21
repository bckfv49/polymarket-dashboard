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
  liquidity: number;
  change24h: number | null;
  change7d: number | null;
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
  | "change24h"
  | "volume"
  | "volume24h"
  | "liquidity"
  | "end"
  | "conviction";
export type Range = 1 | 7 | 30;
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
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});
export const money = (value: number) => "$" + compact.format(value);
export const dollars = (value: number) => currency.format(value);
export const pct = (p: number, digits = 1) => {
  const num = p * 100;
  if (digits === 1 && num > 0 && num < 0.1) return "<0.1%";
  if (digits === 1 && num > 99.9 && num < 100) return ">99.9%";
  return num.toLocaleString("en-US", { maximumFractionDigits: digits }) + "%";
};
export function delta(n: number | null) {
  if (n === null) return "—";
  const value = Number((Math.abs(n) * 100).toFixed(2));
  if (value === 0) return "0 pp";
  return (n > 0 ? "+" : n < 0 ? "−" : "") + value + " pp";
}
export const date = (seconds: number | null, year = false) =>
  seconds === null
    ? "—"
    : new Date(seconds * 1000).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: year ? "numeric" : undefined,
        timeZone: "UTC",
      });
export const clock = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(11, 19);
export const median = (rows: Market[]) => {
  const sorted = rows.map((r) => r.probability).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};
export function matches(m: Market, search: string) {
  return [m.question, m.category, ...m.outcomes]
    .join(" ")
    .toLowerCase()
    .includes(search.trim().toLowerCase());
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
  const value = (m: Market) =>
    sort === "conviction" ? Math.abs(m.probability - 0.5) : m[sort];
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
export function focusMarket(rows: Market[]) {
  // Start with an actively moving, contested contract with meaningful turnover.
  const score = (m: Market) => Math.abs(m.change24h ?? 0) * m.volume;
  return (
    rows
      .filter((m) => m.probability >= 0.15 && m.probability <= 0.85)
      .sort((a, b) => score(b) - score(a))[0] ?? rows[0]
  );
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
