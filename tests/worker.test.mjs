import { test } from "node:test";
import assert from "node:assert/strict";
import { api, summarize, normalizeHistory } from "../worker/feeds.mjs";

const market = {
  id: "99",
  question: "A vs B",
  outcomes: '["A","B"]',
  outcomePrices: [0.3, 0.7],
  clobTokenIds: ["11", "22"],
  tags: [{ label: "Sports" }],
  bestBid: "0.298",
  bestAsk: "0.31",
};
test("Worker preserves outcome, book and token identity", () => {
  const m = summarize(market);
  assert.equal(m.outcomes[0], "A");
  assert.equal(m.category, "Sports");
  assert.equal(m.token, "11");
  assert.equal(m.ask, 0.31);
  assert.equal(summarize({ ...market, outcomePrices: [] }), undefined);
  assert.equal(summarize({ ...market, closed: true }), undefined);
});
test("Worker rejects invalid readings and normalizes history", () => {
  assert.deepEqual(
    normalizeHistory({
      data: [
        { timestamp: 8, price: 0.3 },
        { timestamp: 3, price: "0.4" },
        { timestamp: 8, price: 0.1 },
        { timestamp: 4, price: null },
      ],
    }),
    [
      [3, 0.4],
      [8, 0.1],
    ],
  );
});
test("sample history never fetches live data", async () => {
  const sample = {
    timestamp: 100,
    markets: [market],
    histories: { 99: [[20, 0.8]] },
  };
  const url = new URL("https://example.org/api/markets/99/history?sample=true");
  assert.deepEqual(await (await api(url, sample)).json(), [[20, 0.8]]);
});
test("Worker keeps intraday and monthly requests separate", async (t) => {
  const buckets = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.pathname === "/markets") return Response.json([market]);
    buckets.push(url.searchParams.get("bucketSeconds"));
    return Response.json({ data: [{ timestamp: 20, price: 0.8 }] });
  });
  const url = new URL("https://example.org/api/markets/99/history");
  await api(url, {});
  url.search = "?intraday=true";
  await api(url, {});
  await api(url, {});
  assert.deepEqual(buckets, ["3600", "300"]);
});

test("Worker sorts levels, drops malformed rows and validates the book timestamp", async (t) => {
  const levels = [
    null,
    { price: "0.5", size: "20" },
    { price: "0.1", size: "15" },
  ];
  let timestamp = "not-a-number";
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.pathname === "/markets")
      return Response.json([{ ...market, id: "88" }]);
    return Response.json({ bids: levels, asks: levels, timestamp });
  });
  const url = new URL("https://example.org/api/markets/88/book");
  assert.equal((await api(url, {})).status, 502);
  timestamp = "123000";
  const book = await (await api(url, {})).json();
  assert.equal(book.timestamp, 123);
  assert.deepEqual(book.asks, [
    [0.1, 15],
    [0.5, 20],
  ]);
  assert.deepEqual(book.bids, book.asks.toReversed());
});
