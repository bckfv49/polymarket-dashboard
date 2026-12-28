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

test("Worker serves whale flow, leaderboard, wallet positions and market holders", async (t) => {
  const wallet = "0x1111111111111111111111111111111111111111";
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.pathname === "/markets")
      return Response.json([{ ...market, id: "77", conditionId: "0xcond" }]);
    if (url.pathname === "/v2/trades")
      return Response.json({
        data: [
          {
            timestamp: 200,
            price: "0.5",
            size: "4000",
            side: "BUY",
            outcome: "Yes",
            title: "Whale test",
            proxy_wallet: wallet,
            name: "DeskA",
          },
        ],
      });
    if (url.pathname === "/v2/leaderboard")
      return Response.json({
        data: [
          {
            rank: 1,
            user_id: wallet,
            user_name: "DeskA",
            pnl: 50000,
            volume: 200000,
          },
        ],
      });
    if (url.pathname === "/v2/positions")
      return Response.json({
        data: [
          {
            title: "Whale test",
            outcome: "Yes",
            current_size: 1000,
            avg_price: 0.4,
            current_price: 0.6,
            current_value: 600,
            total_cost_usdc: 400,
            unrealized_pnl: 200,
            percent_pnl: 50,
          },
        ],
      });
    if (url.pathname === "/v2/holders")
      return Response.json({
        data: [
          {
            holders: [
              {
                proxy_wallet: wallet,
                name: "DeskA",
                amount: 5000,
                outcome_index: 0,
              },
            ],
          },
        ],
      });
    if (url.pathname === "/v2/oi")
      return Response.json({ data: [{ value: 125000 }] });
    return Response.json({});
  });

  const flowRes = await api(
    new URL("https://example.org/api/markets/flow?min=500"),
    {},
  );
  assert.equal(flowRes.status, 200);
  const flow = await flowRes.json();
  assert.equal(flow[0].notional, 2000);
  assert.equal(flow[0].trader, "DeskA");
  assert.equal(
    (await api(new URL("https://example.org/api/markets/flow?min=50"), {}))
      .status,
    422,
  );

  const lbRes = await api(
    new URL("https://example.org/api/markets/leaderboard?period=WEEK"),
    {},
  );
  assert.equal(lbRes.status, 200);
  const lb = await lbRes.json();
  assert.equal(lb[0].roi, 0.25);
  assert.equal(
    (
      await api(
        new URL("https://example.org/api/markets/leaderboard?period=BAD"),
        {},
      )
    ).status,
    422,
  );

  const posRes = await api(
    new URL("https://example.org/api/markets/wallet/" + wallet),
    {},
  );
  assert.equal(posRes.status, 200);
  const pos = await posRes.json();
  assert.equal(pos[0].value, 600);

  const holdRes = await api(
    new URL("https://example.org/api/markets/77/holders"),
    {},
  );
  assert.equal(holdRes.status, 200);
  const hold = await holdRes.json();
  assert.equal(hold.openInterest, 125000);
  assert.equal(hold.yes[0].amount, 5000);
});
