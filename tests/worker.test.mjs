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
