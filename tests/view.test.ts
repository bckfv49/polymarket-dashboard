import { test } from "node:test";
import assert from "node:assert/strict";
import {
  day,
  defaults,
  endStatus,
  latestPair,
  rangeStep,
  pointNear,
  seriesOverlap,
  seriesStep,
  unlimited,
  type Point,
} from "../src/market.ts";
import {
  clearView,
  readView,
  walletOf,
  writeView,
  type ViewState,
} from "../src/urlState.ts";

const query = (search: string) => new URLSearchParams(search);
const options = { startup: defaults, chart: true };

test("a default view leaves the shared URL untouched", () => {
  for (const search of ["", "sample=1", "sample=1&tab=landscape", "tab=flow"]) {
    const params = query(search);
    writeView(params, readView(params, defaults), options);
    assert.equal(params.toString(), search);
  }
});

test("search, filters, order and comparison survive a round trip", () => {
  const view: ViewState = {
    text: "fed & rates",
    category: "Economy",
    preset: "tight",
    filters: { volume: 0, min: 10.5, max: 90, liquidity: 50000, days: 7 },
    order: { sort: "end", desc: true, size: 30 },
    watchView: "markets",
    range: 30,
    market: "901",
    compare: "902",
  };
  const params = query("sample=1");
  writeView(params, view, options);
  assert.deepEqual(readView(query(params.toString()), defaults), view);
  assert.equal(params.get("sample"), "1");
  assert.equal(params.get("range"), "30D");
  clearView(params);
  assert.equal(params.toString(), "sample=1");
});

test("a link spells out startup filters that only one browser knows", () => {
  const startup = { ...defaults, volume: 5000000 };
  const params = query("");
  writeView(params, readView(params, startup), { startup, chart: true });
  assert.equal(readView(params, defaults).filters.volume, 5000000);

  // Returning to the public defaults must survive a reload in the same browser.
  writeView(
    params,
    { ...readView(params, startup), filters: defaults },
    { startup, chart: true },
  );
  assert.deepEqual(readView(params, startup).filters, defaults);
});

test("damaged link values fall back to defaults", () => {
  const view = readView(
    query(
      "category=__proto__&preset=x&min=90&max=10&volume=&sort=toString&rows=9999&range=1Y&compare=-1&market=x&q=" +
        "a".repeat(300),
    ),
    defaults,
  );
  assert.deepEqual(view, {
    text: "a".repeat(80),
    category: "",
    preset: "",
    filters: defaults,
    order: { sort: "volume24h", desc: true, size: 15 },
    watchView: "markets",
    range: 7,
    market: "",
    compare: "",
  });
  assert.equal(walletOf(query("wallet=0x12")), "");
  assert.equal(
    walletOf(query("wallet=0x" + "AB".repeat(20))),
    "0x" + "ab".repeat(20),
  );
});

test("the watchlist starts without limits and Flow drops screener settings", () => {
  const watch = readView(query("tab=watchlist&view=wallets"), defaults);
  assert.deepEqual(watch.filters, unlimited);
  assert.equal(watch.watchView, "wallets");
  const params = query("tab=flow");
  writeView(
    params,
    { ...watch, text: "btc", range: 1, market: "6", compare: "7" },
    { startup: defaults, chart: false },
  );
  assert.equal(params.toString(), "tab=flow");
});

test("the main market is linked only where a panel shows it", () => {
  for (const [tab, expected] of [
    ["", "market=6&compare=7"],
    ["tab=watchlist", "tab=watchlist&market=6&compare=7"],
    ["tab=landscape", "tab=landscape&compare=7"],
  ]) {
    const params = query(tab);
    const view = readView(params, defaults);
    writeView(params, { ...view, market: "6", compare: "7" }, options);
    assert.equal(params.toString(), expected);
  }
});

test("comparison uses the shared period and the spacing of the series", () => {
  const step = (from: number, count: number, gap: number): Point[] =>
    Array.from({ length: count }, (_, i) => [from + i * gap, 0.4 + i / 1000]);
  const fine = step(0, 100, 300);
  const late = step(30000, 10, 300);
  assert.equal(seriesStep(fine), 300);
  assert.equal(seriesOverlap(fine, late, 300), null);
  assert.equal(seriesOverlap(fine, [], 300), null);

  const hourly = step(1800, 5, 3600);
  assert.deepEqual(seriesOverlap(fine, hourly, 3600), {
    from: 1800,
    to: 16200,
    tolerance: 3600,
  });

  const shifted = step(3000, 20, 300);
  const overlap = seriesOverlap(fine, shifted, 3600)!;
  assert.deepEqual(overlap, { from: 3000, to: 8700, tolerance: 300 });
  // 40 minutes apart passed the old one-hour tolerance.
  assert.equal(pointNear(shifted, 8700 + 2400, overlap.tolerance), null);
  const times = (a: Point[], b: Point[], shared = overlap) =>
    latestPair(a, b, shared)?.map(([time]) => time);
  assert.deepEqual(times(fine, shifted), [8700, 8700]);
  assert.deepEqual(times(shifted, fine), [8700, 8700]);
});

test("the compared pair prefers the same moment inside the shared period", () => {
  const at = (...times: number[]): Point[] => times.map((t) => [t, 0.5]);
  const pair = (a: Point[], b: Point[], resolution: number) => {
    const shared = seriesOverlap(a, b, resolution);
    return shared && latestPair(a, b, shared)?.map(([time]) => time);
  };
  assert.deepEqual(
    pair(at(0, 3600, 7200, 7500), at(0, 3600, 7200, 7400), 3600),
    [7200, 7200],
  );
  // A common moment long before the newest pair is not the latest one.
  assert.deepEqual(
    pair(at(0, 36000, 72000), at(0, 36100, 71900, 73000), 3600),
    [72000, 71900],
  );
  // Two sparse points a day apart do not make an hour-old price current.
  assert.equal(rangeStep(1, false), 300);
  assert.equal(rangeStep(1, true), 3600);
  assert.equal(rangeStep(7, false), 3600);
  assert.equal(
    seriesOverlap(at(0, 86400), at(3600, 90000), 300)!.tolerance,
    300,
  );
  assert.equal(pair(at(0, 86400), at(3600, 90000), 300), undefined);
});

test("an unresolved market past its date never shows negative days", () => {
  const now = 1_800_000_000;
  assert.equal(endStatus(now + 2 * day, now), "2 days to close");
  assert.equal(endStatus(now + 60, now), "Closes within a day");
  assert.equal(
    endStatus(now - 2 * day, now),
    "Ended 2d ago · Awaiting resolution",
  );
  assert.equal(endStatus(null, now), "");
});
