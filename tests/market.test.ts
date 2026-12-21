import { test } from "node:test";
import assert from "node:assert/strict";
import {
  csv,
  day,
  defaults,
  delta,
  filterMarkets,
  median,
  movers,
  pct,
  rank,
  ticks,
  windowPoints,
  type Market,
} from "../src/market.ts";

const row: Market = {
  id: "1",
  question: "Will [BTC] rise?",
  image: "",
  event: "btc",
  category: "Crypto",
  rules: "",
  outcomes: ["Yes", "No"],
  probability: 0.02,
  volume: 100000,
  volume24h: 1000,
  liquidity: 10,
  change24h: null,
  change7d: 0,
  end: null,
};
test("search treats punctuation literally and includes both bounds", () => {
  const rows = [
    row,
    { ...row, probability: 0.98 },
    { ...row, probability: 0.019 },
  ];
  assert.equal(filterMarkets(rows, defaults, "[btc]", "Crypto").length, 2);
  assert.equal(filterMarkets(rows, defaults, "", "Sports").length, 0);
});
test("numeric sort keeps missing changes last and leaves the input alone", () => {
  const rows = [row, { ...row, change24h: -0.1 }, { ...row, change24h: 0.02 }];
  for (const desc of [true, false])
    assert.equal(rank(rows, "change24h", desc).at(-1), row);
  assert.equal(rows[0], row);
});
test("movers keep the largest absolute move per event", () => {
  const rows = [
    row,
    { ...row, id: "2", change24h: -0.1 },
    { ...row, id: "3", change24h: 0.05 },
    { ...row, id: "4", event: "eth", change24h: 0.07 },
  ];
  assert.deepEqual(
    movers(rows, "change24h").map((m) => m.id),
    ["2", "4"],
  );
  assert.equal(movers(rows, "change7d").length, 0);
});
test("median and percentage-point display preserve units", () => {
  assert.equal(median([row, { ...row, probability: 0.98 }]), 0.5);
  assert.equal(delta(0.0125), "+1.25 pp");
  assert.equal(delta(null), "—");
  assert.equal(pct(0.0005), "<0.1%");
  assert.equal(pct(0.9995), ">99.9%");
});
test("axis fits every observation even for fractional steps or a flat line", () => {
  for (const prices of [
    [0.197, 0.663],
    [0],
    [1],
    [0, 1],
    [0.9991, 0.9993],
    [0.08, 0.46],
  ]) {
    const bounds = ticks(prices);
    assert.ok(bounds[0] >= 0 && bounds[0] <= Math.min(...prices));
    assert.ok(bounds.at(-1)! <= 1 && bounds.at(-1)! >= Math.max(...prices));
    assert.ok(bounds[0] < bounds.at(-1)!);
  }
});
test("date ranges use timestamps, not the number of observations", () => {
  assert.deepEqual(
    windowPoints(
      [
        [1, 0],
        [day, 0.2],
        [2 * day, 0.4],
        [3 * day, 0.5],
      ],
      1,
      2 * day,
    ),
    [
      [day, 0.2],
      [2 * day, 0.4],
    ],
  );
});
test("CSV escapes user content without turning signed numbers into strings", () => {
  assert.equal(csv([['"a",b', "=BAD", -3]]), '"""a"",b","\'=BAD","-3"');
});

test("closing windows exclude expired and undated contracts", () => {
  const filter = { ...defaults, days: 1, liquidity: 10 };
  const ending = { ...row, end: day };
  assert.deepEqual(
    filterMarkets(
      [
        row,
        ending,
        { ...ending, end: day * 2 },
        { ...ending, liquidity: 9 },
        { ...ending, end: 1 },
      ],
      filter,
      "",
      "",
      100,
    ),
    [ending],
  );
});
