import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDailyFeeStats } from "../src/traderAnalytics.ts";
import { api, summarize, normalizeHistory, rounded } from "../worker/feeds.mjs";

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
test("Worker falls back to event tags and does not replace a real zero", () => {
  const m = summarize({
    ...market,
    tags: [],
    events: [{ tags: [{ label: "Fed" }] }],
    volumeNum: null,
    volume: "2500",
    liquidityNum: 0,
    liquidity: "1000",
  });
  assert.deepEqual([m.category, m.volume, m.liquidity], ["Economy", 2500, 0]);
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
  assert.equal(book.timestampMs, 123000);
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

test("Worker serves trader profile search, biggest winners and full wallet dossier with deposits", async (t) => {
  const wallet = "0x4444444444444444444444444444444444444444";
  t.mock.method(globalThis, "fetch", async (input) => {
    const url =
      typeof input === "string" ? new URL(input) : new URL(input.url ?? input);
    if (url.hostname.includes("publicnode") || url.hostname.includes("drpc")) {
      return Response.json([
        {
          id: 1,
          result:
            "0x0000000000000000000000000000000000000000000000000000000005f5e100",
        },
        { id: 2, result: "0x0" },
        { id: 3, result: "0x0" },
      ]);
    }
    if (url.pathname === "/public-search")
      return Response.json({
        profiles: [
          {
            proxyWallet: wallet,
            name: "WhaleAlpha",
            pseudonym: "Fast-Fox",
            verifiedBadge: true,
          },
        ],
      });
    if (url.pathname === "/public-profile")
      return Response.json({
        name: "WhaleAlpha",
        takerTier: 5,
        takerTierName: "Diamond",
        weightedVolume: 2150000,
        createdAt: "2026-01-01T00:00:00Z",
      });
    if (url.pathname === "/v2/user-stats")
      return Response.json({
        data: {
          trades: 42,
          biggest_win: 15000,
          views: 900,
          join_date: 1767225600,
          all_time_pnl: {
            economic_pnl: 25000,
            realized_pnl: 20000,
            realized_lp_pnl: 350,
            unrealized_pnl: 5000,
            trade_pnl: 26000,
            fees: -2600,
            fees_refunded: 600,
            fees_paid: -2000,
            maker_rebate: 1000,
            taker_rebate: 400,
            reward_income: 300,
            yield_income: 50,
            wallet_income: 1750,
            volume: 420000,
            volume_usdc: 250000,
            trade_count: 180,
          },
        },
      });
    if (url.pathname === "/v2/user-pnl")
      return Response.json({
        data: {
          points: [
            {
              timestamp: 1798329600,
              economic_pnl: 0,
              fees: -600,
              fees_refunded: 100,
              fees_paid: -500,
              maker_rebate: 200,
              reward_income: 100,
              wallet_income: 300,
              volume_usdc: 50000,
              trade_count: 30,
            },
            {
              timestamp: 1798416000,
              economic_pnl: 25000,
              fees: -2600,
              fees_refunded: 600,
              fees_paid: -2000,
              maker_rebate: 1000,
              taker_rebate: 400,
              reward_income: 300,
              yield_income: 50,
              wallet_income: 1750,
              volume_usdc: 250000,
              trade_count: 180,
            },
          ],
        },
      });
    if (url.pathname === "/v2/activity") {
      if ((url.searchParams.get("type") || "").includes("DEPOSIT"))
        return Response.json({
          data: [
            {
              type: "DEPOSIT",
              usdc_size: 10000,
              timestamp: 110,
              transaction_hash: "0xaaa",
            },
            {
              type: "WITHDRAWAL",
              usdc_size: 15000,
              timestamp: 190,
              transaction_hash: "0xbbb",
            },
          ],
          pagination: { has_more: false, next_cursor: null },
        });
      return Response.json({
        data: [
          {
            type: "REWARD",
            usdc_size: 300,
            timestamp: 1798380000,
            transaction_hash: "0xrew",
          },
          {
            type: "YIELD",
            usdc_size: 50,
            timestamp: 1798390000,
            transaction_hash: "0xyld",
          },
        ],
        pagination: { has_more: false, next_cursor: null },
      });
    }
    if (url.pathname === "/v2/positions") return Response.json({ data: [] });
    if (url.pathname === "/v2/biggest-winners")
      return Response.json({
        data: [
          {
            win_rank: 1,
            user_id: wallet,
            user_name: "WhaleAlpha",
            event_title: "Election Winner",
            event_slug: "election-winner",
            pnl: 15000,
            initial_value: 5000,
            final_value: 20000,
            resolved_at: 200,
          },
        ],
      });
    return Response.json({});
  });

  const psRes = await api(
    new URL("https://example.org/api/markets/profiles/search?q=Whale"),
    {},
  );
  assert.equal(psRes.status, 200);
  assert.equal((await psRes.json())[0].name, "WhaleAlpha");

  const winRes = await api(
    new URL(
      "https://example.org/api/markets/winners?period=WEEK&category=POLITICS",
    ),
    {},
  );
  assert.equal(winRes.status, 200);
  const wins = await winRes.json();
  assert.equal(wins[0].multiple, 4);

  const profRes = await api(
    new URL(`https://example.org/api/markets/wallet/${wallet}/profile`),
    {},
  );
  assert.equal(profRes.status, 200);
  const prof = await profRes.json();
  assert.equal(prof.takerTier, 5);
  assert.equal(prof.takerTierName, "Diamond");
  assert.equal(prof.weightedVolume, 2150000);
  assert.equal(prof.cashflowSummary.totalDeposited, 10000);
  assert.equal(prof.cashflowSummary.totalWithdrawn, 15000);
  assert.equal(prof.cashflowSummary.houseMoney, true);
  assert.equal(prof.balances.pusd, 100);
  assert.equal(prof.attribution.feesPaid, -2000);
  assert.equal(prof.attribution.feesGross, -2600);
  assert.equal(prof.attribution.feesRefunded, 600);
  assert.equal(prof.payouts.length, 2);
  assert.equal(prof.payouts[0].type, "YIELD");
  assert.equal(prof.equityCurve.at(-1).rewardIncome, 300);
});

test("partial wallet responses mark missing feeds and use portfolio value for paged positions", async (t) => {
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname === "/v2/user-stats")
      return Response.json({
        data: { all_time_pnl: { economic_pnl: 25, fees_paid: -5 } },
      });
    if (url.pathname === "/v2/positions")
      return Response.json({ data: [], pagination: { has_more: true } });
    if (url.pathname === "/v2/value")
      return Response.json({ data: { value: 9000 } });
    if (url.hostname.includes("publicnode") || url.hostname.includes("drpc"))
      return Response.json([
        { id: 1, result: "0x0" },
        { id: 2, error: {} },
      ]);
    return new Response(null, { status: 503 });
  });
  const result = await api(
    new URL(
      "https://example.org/api/markets/wallet/0x" + "6".repeat(40) + "/profile",
    ),
    {},
  );
  assert.equal(result.status, 200);
  const profile = await result.json();
  assert.equal(profile.balances, null);
  assert.equal(profile.openValue, 9000);
  assert.equal(profile.openTruncated, true);
  assert.equal(profile.closedTruncated, true);
  assert.equal(profile.cashflowSummary.unavailable, true);
  assert.equal(profile.payoutsUnavailable, true);
  assert.equal(profile.historyUnavailable, true);
  assert.equal(profile.attribution.economicPnl, 25);
});

test("missing wallet stats trigger the positions fallback", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: null }));
  const result = await api(
    new URL(
      "https://example.org/api/markets/wallet/0x" + "7".repeat(40) + "/profile",
    ),
    {},
  );
  assert.equal(result.status, 502);
});

test("wallet retries can recover missing history immediately", async (t) => {
  let attempt = 0;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname === "/v2/user-stats")
      return Response.json({
        data: { all_time_pnl: { economic_pnl: 12, fees_paid: -1 } },
      });
    if (url.pathname === "/v2/user-pnl")
      return ++attempt === 1
        ? new Response(null, { status: 503 })
        : Response.json({
            data: {
              points: [{ timestamp: 1234, economic_pnl: 12, fees_paid: -1 }],
            },
          });
    if (url.hostname.includes("publicnode"))
      return Response.json([1, 2, 3].map((id) => ({ id, result: "0x0" })));
    return Response.json({ data: [] });
  });
  const url = new URL(
    "https://example.org/api/markets/wallet/0x" + "8".repeat(40) + "/profile",
  );
  assert.ok((await (await api(url, {})).json()).historyUnavailable);
  assert.equal((await (await api(url, {})).json()).equityCurve.length, 1);
  assert.equal((await (await api(url, {})).json()).equityCurve.length, 1);
  assert.equal(attempt, 2);
});

test("Worker identifies a malformed ranking as partial", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json(
      url.searchParams.get("offset") === "100"
        ? { error: "unavailable" }
        : [{ ...market, id: "234" }],
    ),
  );
  const overview = await (
    await api(new URL("https://example.org/api/markets"), {})
  ).json();
  assert.equal(overview.partial, true);
  assert.deepEqual(
    overview.markets.map((row) => row.id),
    ["234"],
  );
});

test("Flow enforces the threshold and trades require a valid side and timestamp", async (t) => {
  const trade = {
    title: "Cup",
    timestamp: 123,
    price: "0.5",
    size: 5000,
    side: "sell",
    condition_id: "c1",
  };
  const data = [
    trade,
    { ...trade, size: 1999 },
    {
      ...trade,
      condition_id: "c2",
      side: "BUY",
      price: 0.6699999997,
      size: 1492.537314,
    },
    { ...trade, side: null },
    { ...trade, side: "UNKNOWN" },
    { ...trade, timestamp: -10 },
    { ...trade, price: true },
    null,
  ];
  let invalid = true;
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.pathname === "/markets")
      return Response.json([{ ...market, id: "501", conditionId: "c1" }]);
    if (url.searchParams.has("conditionId") && invalid)
      return Response.json({ error: "offline" });
    return Response.json({ data });
  });
  const flow = new URL("https://example.org/api/markets/flow?min=1000");
  assert.deepEqual(
    (await (await api(flow, {})).json()).map((r) => [r.side, r.notional]),
    [
      ["SELL", 2500],
      ["BUY", 1000],
    ],
  );
  flow.search = "?min=2500.9";
  assert.equal((await api(flow, {})).status, 422);
  const trades = new URL("https://example.org/api/markets/501/trades");
  assert.equal((await api(trades, {})).status, 502);
  invalid = false;
  assert.deepEqual(
    (await (await api(trades, {})).json()).map((r) => [r.side, r.size]),
    [
      ["SELL", 5000],
      ["SELL", 1999],
    ],
  );
});

test("Worker respects string holder outcome indexes and ignores unknowns", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.pathname === "/markets")
      return Response.json([{ ...market, id: "502", conditionId: "c2" }]);
    if (url.pathname === "/v2/oi") return new Response(null, { status: 503 });
    return Response.json({
      data: [
        {
          holders: [
            {
              proxy_wallet: "0x" + "1".repeat(40),
              amount: 75,
              outcome_index: "1",
            },
            {
              proxy_wallet: "0x" + "2".repeat(40),
              amount: 10,
              outcome_index: 3,
            },
          ],
        },
      ],
    });
  });
  const result = await (
    await api(new URL("https://example.org/api/markets/502/holders"), {})
  ).json();
  assert.deepEqual(result.yes, []);
  assert.deepEqual(
    result.no.map((row) => row.amount),
    [75],
  );
  assert.equal(result.openInterest, null);
});

test("Profile retains sub-cent deposits and stops on repeated activity cursors", async (t) => {
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname === "/v2/user-stats")
      return Response.json({
        data: { all_time_pnl: { economic_pnl: 5, fees_paid: -2 } },
      });
    if (url.pathname === "/v2/activity") {
      const type = url.searchParams.get("type").includes("DEPOSIT")
        ? "DEPOSIT"
        : "YIELD";
      const timestamp = url.searchParams.has("cursor") ? 1235 : 1234;
      return Response.json({
        data: [{ type, timestamp, usdc_size: "0.004" }],
        pagination: { has_more: true, next_cursor: "stuck" },
      });
    }
    return new Response(null, { status: 503 });
  });
  const profile = await (
    await api(
      new URL(
        "https://example.org/api/markets/wallet/0x" +
          "9".repeat(40) +
          "/profile",
      ),
      {},
    )
  ).json();
  assert.equal(profile.cashflowSummary.depositCount, 2);
  assert.equal(profile.cashflowSummary.totalDeposited, 0.01);
  assert.ok(profile.cashflowSummary.truncated);
  assert.ok(profile.payoutsTruncated);
  assert.equal(profile.payouts.length, 2);
});

test("Malformed open positions trigger the portfolio value fallback", async (t) => {
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname === "/v2/user-stats")
      return Response.json({
        data: { all_time_pnl: { economic_pnl: 1, fees_paid: 0 } },
      });
    if (url.pathname === "/v2/positions")
      return Response.json({
        data:
          url.searchParams.get("status") === "OPEN"
            ? [
                { title: "Known", current_size: 5, current_value: 2 },
                { title: "Missing value", current_size: 8 },
              ]
            : [],
      });
    if (url.pathname === "/v2/value")
      return Response.json({ data: { value: 7 } });
    return new Response(null, { status: 503 });
  });
  const result = await (
    await api(
      new URL(
        "https://example.org/api/markets/wallet/0x" +
          "b".repeat(40) +
          "/profile",
      ),
      {},
    )
  ).json();
  assert.equal(result.openPositions.length, 1);
  assert.equal(result.openValue, 7);
  assert.ok(result.openTruncated);
});

test("Pages coalesces cold lookups and only cancels when the last reader leaves", async (t) => {
  const calls = [];
  const ready = Promise.withResolvers();
  let marketSignal;
  t.mock.method(globalThis, "fetch", async (url, { signal }) => {
    calls.push(url.pathname);
    if (url.pathname === "/markets") {
      marketSignal = signal;
      await ready.promise;
      signal.throwIfAborted();
      return Response.json([{ ...market, id: "6401" }]);
    }
    if (url.pathname === "/book")
      return Response.json({ timestamp: 123000, bids: [], asks: [] });
    return Response.json({ data: [{ timestamp: 222, price: 0.6 }] });
  });
  const a = new AbortController();
  const b = new AbortController();
  const url = new URL("https://example.org/api/markets/6401/history");
  const abandoned = api(url, {}, a.signal);
  const history = api(url, {}, b.signal);
  const second = api(url, {}, new AbortController().signal);
  const book = api(
    new URL("https://example.org/api/markets/6401/book"),
    {},
    new AbortController().signal,
  );
  a.abort();
  ready.resolve();
  await assert.rejects(abandoned, { name: "AbortError" });
  assert.equal(marketSignal.aborted, false);
  assert.deepEqual(await (await history).json(), [[222, 0.6]]);
  assert.deepEqual(await (await second).json(), [[222, 0.6]]);
  assert.equal((await book).status, 200);
  assert.deepEqual(calls.sort(), ["/book", "/markets", "/v2/prices-history"]);
});

test("Abandoning every reader cancels a Pages request and allows an immediate retry", async (t) => {
  const signals = [];
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    signals.push(signal);
    if (signals.length === 1)
      await new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      );
    return Response.json({ data: [] });
  });
  const url = new URL("https://example.org/api/markets/flow?min=7744");
  const controller = new AbortController();
  const abandoned = api(url, {}, controller.signal);
  controller.abort();
  const retry = api(url, {}, new AbortController().signal);
  await assert.rejects(abandoned, { name: "AbortError" });
  assert.equal(signals[0].aborted, true);
  assert.equal((await retry).status, 200);
  assert.equal(signals.length, 2);
  await assert.rejects(api(url, {}, controller.signal), { name: "AbortError" });
});

test("Fresh history survives a metadata outage until its own cache expires", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  t.mock.method(console, "error", () => {});
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url.pathname);
    if (url.pathname === "/markets")
      return calls.length === 1
        ? Response.json([{ ...market, id: "6402" }])
        : new Response(null, { status: 503 });
    return Response.json({ data: [{ timestamp: 100, price: 0.44 }] });
  });
  const url = new URL("https://example.org/api/markets/6402/history");
  const first = await (await api(url, {})).json();
  now += 121000;
  assert.deepEqual(await (await api(url, {})).json(), first);
  assert.equal(calls.length, 2);
  now += 180000;
  assert.equal((await api(url, {})).status, 502);
});

test("Failed concurrent requests are shared but do not poison a later retry", async (t) => {
  t.mock.method(console, "error", () => {});
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () =>
    ++calls === 1
      ? new Response(null, { status: 503 })
      : Response.json({ data: [] }),
  );
  const read = () =>
    api(
      new URL("https://example.org/api/markets/flow?min=1888"),
      {},
      new AbortController().signal,
    );
  const responses = await Promise.all([read(), read(), read()]);
  assert.deepEqual(
    responses.map((r) => r.status),
    [502, 502, 502],
  );
  assert.equal(calls, 1);
  assert.equal((await read()).status, 200);
  assert.equal(calls, 2);
});

test("Portfolio fallback starts in parallel with slow optional feeds", async (t) => {
  const gate = Promise.withResolvers();
  let started = false;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname === "/v2/user-stats")
      return Response.json({
        data: { all_time_pnl: { economic_pnl: 10, fees_paid: -1 } },
      });
    if (url.pathname === "/v2/value") {
      started = true;
      return Response.json({ data: { value: 580 } });
    }
    if (url.pathname === "/v2/positions")
      return Response.json({ data: [], pagination: { has_more: true } });
    if (url.pathname === "/public-profile") await gate.promise;
    return new Response(null, { status: 503 });
  });
  const result = api(
    new URL(
      "https://example.org/api/markets/wallet/0x" + "c".repeat(40) + "/profile",
    ),
    {},
    new AbortController().signal,
  );
  await new Promise((resolve) => setImmediate(resolve));
  const beforeRelease = started;
  gate.resolve();
  assert.equal((await (await result).json()).openValue, 580);
  assert.equal(beforeRelease, true);
});

test("An invalid mandatory profile feed cancels slow optional requests", async (t) => {
  t.mock.method(console, "error", () => {});
  const gate = Promise.withResolvers();
  let waitSignal;
  t.mock.method(globalThis, "fetch", async (input, { signal }) => {
    const url = new URL(input);
    if (url.pathname === "/v2/user-stats") return Response.json({ data: null });
    if (url.pathname === "/public-profile") {
      waitSignal = signal;
      await gate.promise;
    }
    return new Response(null, { status: 503 });
  });
  const result = api(
    new URL(
      "https://example.org/api/markets/wallet/0x" + "d".repeat(40) + "/profile",
    ),
    {},
    new AbortController().signal,
  );
  await new Promise((resolve) => setImmediate(resolve));
  const aborted = waitSignal.aborted;
  gate.resolve();
  assert.equal((await result).status, 502);
  assert.ok(aborted);
});

test("Activity page errors keep recent transfers visible and allow immediate retry", async (t) => {
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname === "/v2/user-stats")
      return Response.json({
        data: { all_time_pnl: { economic_pnl: 8, fees_paid: -2 } },
      });
    if (url.pathname === "/v2/user-pnl")
      return Response.json({ data: { points: [] } });
    if (
      url.pathname === "/v2/activity" &&
      url.searchParams.get("type").includes("DEPOSIT")
    ) {
      const first = !url.searchParams.has("cursor");
      if (!first && ++attempts === 1)
        return new Response(null, { status: 503 });
      return Response.json({
        data: [
          { type: "DEPOSIT", usdc_size: 100, timestamp: first ? 300 : 200 },
        ],
        pagination: { has_more: first, next_cursor: "two" },
      });
    }
    if (url.hostname.includes("publicnode"))
      return Response.json([1, 2, 3].map((id) => ({ id, result: "0x0" })));
    return Response.json({ data: [] });
  });
  const url = new URL(
    "https://example.org/api/markets/wallet/0x" + "e".repeat(40) + "/profile",
  );
  const profile = await (await api(url, {})).json();
  assert.equal(profile.cashflowSummary.totalDeposited, 100);
  assert.equal(profile.cashflowSummary.truncated, true);
  assert.equal(profile.partial, true);
  assert.equal(
    (await (await api(url, {})).json()).cashflowSummary.totalDeposited,
    200,
  );
});

test("Transfer pages share one timeout budget", async (t) => {
  let now = Date.now();
  const budgets = [];
  const timeouts = new WeakMap();
  t.mock.method(Date, "now", () => now);
  t.mock.method(AbortSignal, "timeout", (ms) => {
    const signal = new AbortController().signal;
    timeouts.set(signal, ms);
    return signal;
  });
  t.mock.method(AbortSignal, "any", (signals) =>
    signals.find((signal) => timeouts.has(signal)),
  );
  t.mock.method(globalThis, "fetch", async (input, { signal }) => {
    const url = new URL(input);
    if (url.pathname === "/v2/user-stats")
      return Response.json({
        data: { all_time_pnl: { economic_pnl: 8, fees_paid: -2 } },
      });
    if (
      url.pathname === "/v2/activity" &&
      url.searchParams.get("type").includes("DEPOSIT")
    ) {
      budgets.push(timeouts.get(signal));
      now += 9000;
      return Response.json({
        data: [{ type: "DEPOSIT", usdc_size: 75, timestamp: 123 }],
        pagination: { has_more: true, next_cursor: String(now) },
      });
    }
    return new Response(null, { status: 503 });
  });
  const url = new URL(
    "https://example.org/api/markets/wallet/0x" + "f".repeat(40) + "/profile",
  );
  const profile = await (await api(url, {})).json();
  assert.deepEqual(budgets, [12000, 3000]);
  assert.ok(profile.cashflowSummary.truncated);
});

test("Worker caches market searches case-insensitively and validates icon origin", async (t) => {
  const queries = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    queries.push(url.searchParams.get("q"));
    return Response.json({
      events: [{ slug: "cup", markets: [{ ...market, id: "7701" }] }],
    });
  });
  await api(
    new URL("https://example.org/api/markets/search?q=ElectionCase"),
    {},
  );
  await api(
    new URL("https://example.org/api/markets/search?q=electioncase"),
    {},
  );
  assert.deepEqual(queries, ["ElectionCase"]);
  assert.equal(
    summarize({
      ...market,
      icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/ok.png",
    }).image,
    "https://polymarket-upload.s3.us-east-2.amazonaws.com/ok.png",
  );
  assert.equal(
    summarize({
      ...market,
      icon: "https://evil.example/ok.png",
    }).image,
    "",
  );
});

test("the first book after a stream disconnect bypasses the previous snapshot", async (t) => {
  const asks = [0.55, 0.73];
  t.mock.method(globalThis, "fetch", async (url) => {
    if (new URL(url).pathname === "/markets")
      return Response.json([{ ...market, id: "99401" }]);
    return Response.json({
      timestamp: Date.now(),
      bids: [],
      asks: [{ price: asks.shift(), size: 5 }],
    });
  });
  const url = new URL("https://example.org/api/markets/99401/book");
  for (const price of [0.55, 0.73]) {
    const book = await (
      await api(url, {}, new AbortController().signal)
    ).json();
    assert.equal(book.asks[0][0], price);
  }
});

test("the positions fallback requests only open positions", async (t) => {
  let status;
  t.mock.method(globalThis, "fetch", async (input) => {
    status = new URL(input).searchParams.get("status");
    return Response.json({ data: [] });
  });
  const wallet = "0x" + "a1".repeat(20);
  await api(new URL("https://example.org/api/markets/wallet/" + wallet), {});
  assert.equal(status, "OPEN");
});

test("closed results compare wins and losses over the same period", async (t) => {
  t.mock.method(console, "error", () => {});
  const row = (id, last_event_at, total_pnl) => ({
    title: id,
    condition_id: id,
    outcome: "Yes",
    total_pnl,
    last_event_at,
  });
  let truncated = { CLOSED: true, REDEEMABLE: true };
  const batches = {
    CLOSED: [row("win-new", 300, 5), row("win-old", 200, 5)],
    REDEEMABLE: [row("loss-new", 250, -5), row("loss-old", 100, -5)],
  };
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname === "/v2/user-stats")
      return Response.json({
        data: { all_time_pnl: { economic_pnl: 1, fees_paid: 0 } },
      });
    const status = url.searchParams.get("status");
    if (url.pathname === "/v2/positions")
      return Response.json({
        data: batches[status] ?? [],
        pagination: { has_more: truncated[status] ?? false },
      });
    return new Response(null, { status: 503 });
  });
  async function titles(wallet) {
    const res = await api(
      new URL(`https://example.org/api/markets/wallet/${wallet}/profile`),
      {},
    );
    return (await res.json()).closedPositions.map((p) => p.title);
  }
  assert.deepEqual(await titles("0x" + "b1".repeat(20)), [
    "win-new",
    "loss-new",
    "win-old",
  ]);
  truncated = { CLOSED: false, REDEEMABLE: true };
  assert.deepEqual(await titles("0x" + "b2".repeat(20)), [
    "win-new",
    "loss-new",
    "win-old",
    "loss-old",
  ]);
  truncated = {};
  assert.equal((await titles("0x" + "b3".repeat(20))).length, 4);
});

const profileFeed = (t, { stats = {}, points = [], closed, activity }) => {
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname === "/v2/user-stats")
      return Response.json({
        data: { all_time_pnl: { economic_pnl: 1, fees_paid: 0, ...stats } },
      });
    if (url.pathname === "/v2/user-pnl")
      return Response.json({ data: { points } });
    if (url.pathname === "/v2/positions")
      return Response.json(
        closed?.[url.searchParams.get("status")] ?? { data: [] },
      );
    if (
      url.pathname === "/v2/activity" &&
      url.searchParams.get("type").includes("DEPOSIT")
    )
      return Response.json({ data: activity ?? [] });
    return new Response(null, { status: 503 });
  });
};
async function profileFor(suffix) {
  const res = await api(
    new URL(
      `https://example.org/api/markets/wallet/0x${suffix.repeat(20)}/profile`,
    ),
    {},
  );
  return res.json();
}

test("missing wallet metrics stay null and leave the rest of the snapshot valid", async (t) => {
  profileFeed(t, {
    stats: { maker_rebate: 0 },
    points: [
      { timestamp: 86400, economic_pnl: 5, fees_paid: -1, maker_rebate: 0 },
    ],
  });
  const profile = await profileFor("c1");
  assert.equal(profile.attribution.makerRebate, 0);
  assert.equal(profile.attribution.walletIncome, null);
  assert.equal(profile.attribution.tradeCount, null);
  assert.equal(profile.biggestWin, null);
  assert.equal(profile.equityCurve[0].makerRebate, 0);
  assert.equal(profile.equityCurve[0].rewardIncome, null);
  assert.equal(profile.equityCurve[0].volumeUsdc, null);
  assert.equal(profile.historyUnavailable, false);
});

test("fee history and all-time fees agree to the cent at 2.675", async (t) => {
  profileFeed(t, {
    stats: { fees_paid: -2.675 },
    points: [{ timestamp: 86400, economic_pnl: 0, fees_paid: -2.675 }],
  });
  const profile = await profileFor("c2");
  assert.equal(profile.attribution.feesPaid, -2.675);
  assert.equal(profile.equityCurve[0].feesPaid, -2.675);
  const audit = buildDailyFeeStats(profile.equityCurve, profile.attribution);
  assert.equal(audit.reconciledDiffUsd, 0);
  assert.equal(audit.totalBurned, 2.68);
});

test("closed positions pair each amount with its own percentage", async (t) => {
  const row = (condition_id, fields) => ({
    title: condition_id,
    condition_id,
    outcome: "Yes",
    last_event_at: 300,
    ...fields,
  });
  profileFeed(t, {
    closed: {
      CLOSED: {
        data: [
          row("total", {
            total_pnl: -50,
            realized_pnl: 20,
            percent_realized_pnl: 40,
            total_cost_usdc: 200,
          }),
          row("realized", { realized_pnl: 20, percent_realized_pnl: 40 }),
          row("free", {
            total_pnl: 5,
            total_cost_usdc: 0,
            entry_cost_usdc: 10,
          }),
        ],
      },
      REDEEMABLE: { data: [row("unknown", {})] },
    },
  });
  const { closedPositions } = await profileFor("c3");
  assert.deepEqual(
    closedPositions.map((p) => [
      p.title,
      p.status,
      p.pnlBasis,
      p.pnl,
      p.pnlPct,
    ]),
    [
      ["free", "CLOSED", "total", 5, null],
      ["realized", "CLOSED", "realized", 20, null],
      ["total", "CLOSED", "total", -50, -25],
      ["unknown", "REDEEMABLE", "realized", null, null],
    ],
  );
});

test("a truncated list with missing dates reports an unknown period", async (t) => {
  const page = (dates) => ({
    data: dates.map((last_event_at, i) => ({
      title: "m" + i,
      condition_id: "m" + i,
      outcome: "Yes",
      total_pnl: i,
      last_event_at,
    })),
    pagination: { has_more: true },
  });
  profileFeed(t, { closed: { CLOSED: page([null, null]) } });
  const undated = await profileFor("c4");
  assert.equal(undated.closedEdgeUnknown, true);
  assert.equal(undated.closedSince, null);
  assert.equal(undated.closedPositions.length, 2);
  for (const [suffix, dates] of [
    ["d1", [300, 200, 0]],
    ["d2", [300, null, 200]],
  ]) {
    profileFeed(t, { closed: { CLOSED: page(dates) } });
    const mixed = await profileFor(suffix);
    assert.equal(mixed.closedEdgeUnknown, true);
    assert.equal(mixed.closedSince, null);
    assert.equal(mixed.closedPositions.length, 3);
  }
  profileFeed(t, {
    closed: {
      CLOSED: page([300]),
      REDEEMABLE: { data: [{ title: "undated", total_pnl: -1 }] },
    },
  });
  const beside = await profileFor("d3");
  assert.equal(beside.closedEdgeUnknown, true);
  assert.equal(beside.closedPositions.length, 2);
  profileFeed(t, { closed: { CLOSED: page([300, 200]) } });
  const dated = await profileFor("c5");
  assert.equal(dated.closedEdgeUnknown, false);
  assert.equal(dated.closedSince, 200);
});

test("the closed list limit never prefers large results", async (t) => {
  profileFeed(t, {
    closed: {
      CLOSED: {
        data: Array.from({ length: 160 }, (_, i) => ({
          title: "m",
          condition_id: String(i).padStart(3, "0"),
          outcome: "Yes",
          total_pnl: i,
          last_event_at: i < 100 ? 500 : 400,
        })),
      },
    },
  });
  const profile = await profileFor("c6");
  assert.equal(profile.closedPositions.length, 150);
  assert.equal(profile.closedPositions.at(-1).conditionId, "149");
  assert.equal(profile.closedSince, 400);
  assert.equal(profile.closedTruncated, true);
});

test("unreadable transfers mark the funding history incomplete", async (t) => {
  const deposit = (fields) => ({
    type: "DEPOSIT",
    usdc_size: 10,
    timestamp: 100,
    ...fields,
  });
  profileFeed(t, {
    activity: [
      deposit({ transaction_hash: "b" }),
      deposit({ transaction_hash: "a", type: "WITHDRAWAL", usdc_size: 90 }),
      deposit({ usdc_size: "n/a", size: null }),
      deposit({ timestamp: null }),
      deposit({ usdc_size: 0 }),
      { type: "TRADE", usdc_size: "n/a" },
    ],
  });
  const profile = await profileFor("c7");
  assert.equal(profile.cashflowSummary.skipped, 2);
  assert.equal(profile.cashflowSummary.truncated, true);
  assert.equal(profile.cashflowSummary.houseMoney, false);
  assert.deepEqual(
    profile.cashflows.map((e) => e.txHash),
    ["b", "a"],
  );
});

test("a failed mandatory feed cancels the others in every mode", async (t) => {
  t.mock.method(console, "error", () => {});
  let cancelled = 0;
  t.mock.method(globalThis, "fetch", (input, { signal }) => {
    if (new URL(input).pathname === "/v2/user-stats")
      return Promise.resolve(new Response(null, { status: 502 }));
    return new Promise((_, reject) =>
      signal.addEventListener("abort", () => {
        cancelled++;
        reject(signal.reason);
      }),
    );
  });
  const res = await api(
    new URL(
      `https://example.org/api/markets/wallet/0x${"c8".repeat(20)}/profile`,
    ),
    {},
  );
  assert.equal(res.status, 502);
  assert.ok(cancelled >= 7);
});

test("concurrent readers each get their own order book", async (t) => {
  let books = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (new URL(url).pathname === "/markets")
      return Response.json([{ ...market, id: "99402" }]);
    books++;
    return Response.json({ timestamp: Date.now(), bids: [], asks: [] });
  });
  const url = new URL("https://example.org/api/markets/99402/book");
  await api(url, {}, new AbortController().signal);
  const before = books;
  await Promise.all(
    [1, 2].map(() => api(url, {}, new AbortController().signal)),
  );
  assert.equal(books - before, 2);
});

test("query flags and identifiers match the FastAPI adapter", async () => {
  const sample = { timestamp: 1, markets: [], histories: { 7: [[1, 0.5]] } };
  for (const value of ["1", "true", "TRUE"]) {
    const res = await api(
      new URL("https://example.org/api/markets/7/history?sample=" + value),
      sample,
    );
    assert.deepEqual(await res.json(), [[1, 0.5]]);
  }
  const row = summarize(
    { ...market, conditionId: 42, events: undefined },
    { slug: 7 },
  );
  assert.equal(row.condition, "42");
  assert.equal(row.event, "7");
});

test("a condition ID opens the contract with the same identity", async (t) => {
  const condition = "0x" + "aB".repeat(32);
  const requested = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    requested.push(url.searchParams.get("condition_ids"));
    return Response.json([
      { ...market, id: "771", conditionId: "0x" + "cd".repeat(32) },
      { ...market, id: "772", conditionId: condition.toLowerCase() },
    ]);
  });
  const read = (path) => api(new URL("https://example.org/api/markets" + path));
  const found = await (await read("/condition/" + condition)).json();
  assert.equal(found.id, "772");
  assert.ok(found.asOf > 0);
  await read("/772");
  assert.deepEqual(requested, [condition.toLowerCase()]);
  assert.equal((await read("/condition/0x12")).status, 422);
  assert.equal(
    (await read("/condition/0x" + "99".repeat(32))).status,
    404,
    "an unmatched row must not open another contract",
  );
});

test("invalid flags and identifiers are rejected like in FastAPI", async (t) => {
  t.mock.method(globalThis, "fetch", async () => assert.fail("No request"));
  for (const path of [
    "?sample=maybe",
    "?sample=",
    "/1/history?sample=2",
    "/1/history?intraday=maybe",
    "/condition/0x12",
    "/wallet/0x12",
    "/wallet/0x12/profile",
    "/abc",
    "/abc/book",
  ])
    assert.equal(
      (await api(new URL("https://example.org/api/markets" + path), {})).status,
      422,
      path,
    );
  const unknown = new URL("https://example.org/api/markets/1/unknown");
  assert.equal((await api(unknown, {})).status, 404);
});

test("ties round away from zero", () => {
  for (const [value, digits, expected] of [
    [-0.03125, 4, -0.0313],
    [0.125, 2, 0.13],
    [-2.675, 2, -2.68],
    [1.005, 2, 1.01],
    [1e-7, 4, 0],
    [-0.00001, 4, 0],
    [123456789.125, 2, 123456789.13],
    [1e40, 4, 1e40],
  ])
    assert.ok(Object.is(rounded(value, digits), expected), String(value));
});

test("missing PnL or fees do not discard the other metrics", async (t) => {
  profileFeed(t, {
    stats: { fees_paid: null, wallet_income: 9 },
    points: [
      {
        timestamp: 86400,
        economic_pnl: 5,
        fees_paid: null,
        wallet_income: 2,
      },
      {
        timestamp: 172800,
        economic_pnl: null,
        fees_paid: -3,
        wallet_income: 4,
      },
    ],
  });
  const profile = await profileFor("e1");
  assert.equal(profile.attribution.economicPnl, 1);
  assert.equal(profile.attribution.feesPaid, null);
  assert.equal(profile.attribution.walletIncome, 9);
  assert.equal(profile.historyUnavailable, false);
  assert.deepEqual(
    profile.equityCurve.map((p) => [p.economicPnl, p.feesPaid, p.walletIncome]),
    [
      [5, null, 2],
      [null, -3, 4],
    ],
  );
  profileFeed(t, { stats: { economic_pnl: null } });
  assert.equal((await profileFor("e2")).attribution.feesPaid, 0);
});

test("positions without a title keep their result", async (t) => {
  const condition_id = "0x" + "ab".repeat(32);
  const row = (token_id, fields) => ({
    token_id,
    total_pnl: -5,
    last_event_at: 300,
    ...fields,
  });
  profileFeed(t, {
    closed: {
      OPEN: {
        data: [{ token_id: "7".repeat(20), current_size: 5, current_value: 2 }],
      },
      CLOSED: {
        data: [
          row("11", { title: "Known" }),
          row("12", { slug: "fed-cut", condition_id }),
          row("13", { condition_id, last_event_at: 299 }),
          row("123456789012345", { last_event_at: 298 }),
          { total_pnl: 3, last_event_at: 297 },
          null,
        ],
      },
      REDEEMABLE: { data: [row("13", { condition_id })] },
    },
  });
  const profile = await profileFor("e3");
  assert.deepEqual(
    profile.closedPositions.map((p) => p.title),
    ["Known", "fed-cut", "Market 0xabab…abab", "Token 123456…2345"],
  );
  assert.equal(profile.closedPositions[2].tokenId, "13");
  assert.equal(profile.closedSkipped, 2);
  assert.equal(profile.closedTruncated, true);
  assert.equal(profile.openPositions[0].title, "Token 777777…7777");
  assert.equal(profile.openTruncated, false);
});

test("a position takes its status from the row", async (t) => {
  const row = (title, fields) => ({
    title,
    total_pnl: 5,
    last_event_at: 300,
    ...fields,
  });
  profileFeed(t, {
    closed: {
      OPEN: {
        data: [
          {
            title: "resolved",
            redeemable: true,
            current_size: 5,
            current_value: 2,
            unrealized_pnl: 1,
          },
        ],
      },
      CLOSED: {
        data: [
          row("a", { redeemable: true }),
          row("b", { status: "redeemable" }),
          row("c", { redeemable: false }),
          row("d", { status: "OPEN" }),
          row("e"),
        ],
      },
      REDEEMABLE: { data: [row("f", { status: "CLOSED" }), row("g")] },
    },
  });
  const profile = await profileFor("e4");
  assert.deepEqual(
    profile.closedPositions.map((p) => [p.title, p.status, p.pnlBasis]),
    [
      ["a", "REDEEMABLE", "total"],
      ["b", "REDEEMABLE", "total"],
      ["c", "CLOSED", "total"],
      ["e", "CLOSED", "total"],
      ["f", "CLOSED", "total"],
      ["g", "REDEEMABLE", "total"],
    ],
  );
  const [resolved] = profile.openPositions;
  assert.deepEqual(
    [resolved.status, resolved.pnlBasis, resolved.pnl],
    ["REDEEMABLE", "unrealized", 1],
  );
});

test("a failed overview is not requested again for 30 seconds", async (t) => {
  let now = Date.now() + 1e9;
  let calls = 0;
  let offline = true;
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return offline
      ? new Response(null, { status: 503 })
      : Response.json([{ ...market, id: "8801" }]);
  });
  const sample = { timestamp: 1, markets: [], histories: {} };
  const read = async () =>
    (await api(new URL("https://example.org/api/markets"), sample)).json();
  const first = await read();
  assert.notEqual(first.source, "live");
  assert.equal(calls, 3);
  offline = false;
  now += 29_000;
  assert.deepEqual(await read(), first);
  assert.equal(calls, 3);
  now += 1_000;
  assert.equal((await read()).source, "live");
  assert.equal(calls, 6);
});

test("a late overview failure never hides a newer success", async (t) => {
  let now = Date.now() + 2e9;
  t.mock.method(Date, "now", () => now);
  const waiting = [];
  t.mock.method(
    globalThis,
    "fetch",
    () => new Promise((resolve) => waiting.push(resolve)),
  );
  const sample = { timestamp: 1, markets: [], histories: {} };
  const read = async () =>
    (await api(new URL("https://example.org/api/markets"), sample)).json();
  const settle = (from, response) =>
    waiting.slice(from, from + 3).forEach((resolve) => resolve(response()));
  const down = () => new Response(null, { status: 503 });
  const up = () => Response.json([{ ...market, id: "8802" }]);

  const slow = read();
  const quick = read();
  assert.equal(waiting.length, 6);
  settle(3, up);
  const live = await quick;
  assert.equal(live.source, "live");
  now += 5_000;
  settle(0, down);
  assert.deepEqual(await slow, live);
  assert.deepEqual(await read(), live);
  assert.equal(waiting.length, 6);

  // The other order: a failure first, then a success that was already on its way.
  now += 200_000;
  const failing = read();
  const recovering = read();
  settle(6, down);
  assert.equal((await failing).source, "cached");
  settle(9, up);
  const recovered = await recovering;
  assert.equal(recovered.source, "live");
  assert.deepEqual(await read(), recovered);
  assert.equal(waiting.length, 12);

  // An outage after the cache expires still pauses new requests.
  now += 200_000;
  const outage = read();
  settle(12, down);
  assert.equal((await outage).source, "cached");
  assert.equal((await read()).source, "cached");
  assert.equal(waiting.length, 15);
});

test("transfers add up in exact micro-dollars like in FastAPI", async (t) => {
  const transfer = (usdc_size, type = "DEPOSIT") => ({
    type,
    usdc_size,
    timestamp: 100,
  });
  profileFeed(t, { activity: [10.1, 10.2, 10.025].map((v) => transfer(v)) });
  const deposits = (await profileFor("e5")).cashflowSummary;
  assert.equal(deposits.totalDeposited, 30.33);
  assert.equal(deposits.netDeposited, 30.33);
  assert.equal(deposits.avgDeposit, 10.11);
  profileFeed(t, {
    activity: [
      transfer("30.325"),
      ...[10.1, 10.2, 10.025].map((v) => transfer(v, "WITHDRAWAL")),
    ],
  });
  const both = (await profileFor("e6")).cashflowSummary;
  assert.equal(both.totalWithdrawn, 30.33);
  assert.equal(both.netDeposited, 0);
  assert.equal(both.houseMoney, false);
});

test("a position keeps a missing side, size or entry unknown", async (t) => {
  profileFeed(t, {
    closed: {
      OPEN: {
        data: [
          { title: "bare", token_id: "1", current_size: 3, current_value: 2 },
        ],
      },
      CLOSED: {
        data: [
          { title: "b", total_pnl: 5, last_event_at: 300 },
          {
            title: "b",
            total_pnl: 1,
            last_event_at: 300,
            outcome: "No",
            total_size: 0,
            avg_price: 0,
            current_price: 0,
          },
        ],
      },
    },
  });
  const profile = await profileFor("e7");
  const known = (p) => [p.outcome, p.size, p.avgPrice, p.currentPrice];
  assert.deepEqual(known(profile.openPositions[0]), [null, 3, null, null]);
  assert.deepEqual(profile.closedPositions.map(known), [
    [null, null, null, null],
    ["No", 0, 0, 0],
  ]);
});

test("cash balances add up in exact micro-dollars", async (t) => {
  t.mock.method(globalThis, "fetch", async (input) => {
    if (new URL(input).pathname === "/v2/user-stats")
      return Response.json({ data: { all_time_pnl: { economic_pnl: 1 } } });
    if (new URL(input).hostname.includes("polygon"))
      return Response.json(
        [10_100_000, 10_200_000, 10_025_000].map((units, i) => ({
          id: i + 1,
          result: "0x" + units.toString(16),
        })),
      );
    return new Response(null, { status: 503 });
  });
  assert.equal((await profileFor("e8")).balances.totalCash, 30.33);
});
