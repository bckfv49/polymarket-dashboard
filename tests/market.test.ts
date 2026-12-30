import { test } from "node:test";
import assert from "node:assert/strict";
import {
  analyzeTrader,
  applyPreset,
  buildDailyFeeStats,
  csv,
  closestPoint,
  dailyFeeExport,
  date,
  day,
  defaults,
  delta,
  eventClusters,
  feeLedger,
  filterMarkets,
  formatHoldTime,
  formatOdds,
  kellyMetrics,
  median,
  movers,
  openTotals,
  pct,
  percentageParts,
  rank,
  runningNet,
  simulateExecution,
  spreadCents,
  surgeMovers,
  ticks,
  velocity,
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

test("odds formats convert probabilities to cents, decimal and American odds", () => {
  assert.equal(formatOdds(0.5, "pct"), "50%");
  assert.equal(formatOdds(0.316, "cents"), "31.6¢");
  assert.equal(formatOdds(0.25, "dec"), "4.00x");
  assert.equal(formatOdds(0.25, "us"), "+300");
  assert.equal(formatOdds(0.75, "us"), "−300");
  assert.equal(formatOdds(0.0001, "us"), "—");
});

test("velocity detects volume surges while skipping brand-new contracts", () => {
  const surging: Market = {
    ...row,
    id: "10",
    volume: 500000,
    volume24h: 140000,
    volume7d: 350000,
  };
  const brandNew: Market = {
    ...row,
    id: "11",
    volume: 140000,
    volume24h: 140000,
    volume7d: 140000,
  };
  assert.equal(velocity(surging), 2.8);
  assert.equal(velocity(brandNew), null);
  assert.deepEqual(
    surgeMovers([surging, brandNew]).map((item) => item.m.id),
    ["10"],
  );
});

test("event clusters sum loaded probabilities only for confirmed negative risk markets", () => {
  const clusters = eventClusters([
    {
      ...row,
      id: "a",
      event: "election",
      probability: 0.55,
      volume24h: 30000,
      negRisk: true,
    },
    {
      ...row,
      id: "b",
      event: "election",
      probability: 0.48,
      volume24h: 20000,
      negRisk: true,
    },
    { ...row, id: "c", event: "solo", probability: 0.6, volume24h: 50000 },
  ]);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].count, 2);
  assert.equal(clusters[0].probSum, 1.03);
  assert.equal("overround" in clusters[0], false);
  assert.equal(clusters[0].volume24h, 50000);
  for (const negRisk of [false, undefined]) {
    const [mixed] = eventClusters([
      clusters[0].markets[0],
      { ...clusters[0].markets[1], negRisk },
    ]);
    assert.equal(mixed.probSum, null);
    assert.equal(mixed.count, 2);
    assert.equal(mixed.volume24h, 50000);
  }
  assert.equal(
    eventClusters([
      { ...row, id: "a" },
      { ...row, id: "b" },
    ])[0].probSum,
    null,
  );
});

test("order book execution simulator computes VWAP, slippage and partial fills", () => {
  const asks: [number, number][] = [
    [0.4, 1000], // $400
    [0.42, 2000], // $840
  ];
  const fill = simulateExecution(asks, 820, "buy");
  assert.ok(fill);
  assert.equal(fill.filledUsd, 820);
  assert.equal(fill.unfilledUsd, 0);
  assert.equal(fill.filledShares, 2000);
  assert.equal(Number(fill.avgPrice.toFixed(2)), 0.41);
  assert.equal(fill.impactPp, 1);
  assert.equal(fill.levelsConsumed, 2);

  const oversized = simulateExecution(asks, 5000, "buy");
  assert.ok(oversized);
  assert.equal(oversized.filledUsd, 1240);
  assert.equal(oversized.unfilledUsd, 3760);
});

test("selling consumes shares from the best bids and leaves unfilled shares", () => {
  const bids: [number, number][] = [
    [0.4, 1000],
    [0.5, 1000],
  ];
  const sale = simulateExecution(bids, 1500, "sell");
  assert.ok(sale);
  assert.equal(sale.filledShares, 1500);
  assert.equal(sale.filledUsd, 700);
  assert.equal(sale.unfilledShares, 0);
  assert.equal(sale.avgPrice, 700 / 1500);
  assert.equal(sale.impactPp, 3.33);
  assert.equal(sale.levelsConsumed, 2);
  const partial = simulateExecution(bids, 2500, "sell");
  assert.ok(partial);
  assert.equal(partial.filledShares, 2000);
  assert.equal(partial.filledUsd, 900);
  assert.equal(partial.unfilledShares, 500);
  assert.equal(partial.unfilledUsd, 0);
  for (const size of [9, 1000001, NaN]) {
    assert.equal(simulateExecution(bids, size, "sell"), null);
  }
  assert.equal(simulateExecution(bids, 10, "sell")?.filledUsd, 5);
  assert.equal(
    simulateExecution(bids, 1000000, "sell")?.unfilledShares,
    998000,
  );
});

test("Kelly passes inside the spread and at either quote", () => {
  const market = { ...row, probability: 0.565, bid: 0.51, ask: 0.62 };
  for (const fair of [0.51, 0.6, 0.62]) {
    const pass = kellyMetrics(market, fair, 1000);
    assert.equal(pass.side, "Pass");
    assert.equal(pass.entryPrice, null);
    assert.equal(pass.edgePp, 0);
    assert.equal(pass.evPct, 0);
    assert.equal(pass.stakeFull, 0);
    assert.equal(pass.stakeHalf, 0);
    assert.equal(pass.stakeQuarter, 0);
  }
});

test("Kelly buys Yes at the first outcome's ask", () => {
  const yes = kellyMetrics({ bid: 0.38, ask: 0.4 }, 0.55, 1000);
  assert.equal(yes.side, "Yes");
  assert.equal(yes.entryPrice, 0.4);
  assert.equal(yes.edgePp, 15);
  assert.equal(yes.evPct, 37.5);
  assert.equal(yes.fullKellyPct, 25);
  assert.equal(yes.stakeFull, 250);
  assert.equal(yes.stakeHalf, 125);
  assert.equal(yes.stakeQuarter, 62.5);
  assert.equal(yes.expectedProfitHalf, 46.88);
  assert.equal(yes.maxProfitHalf, 187.5);
});

test("Kelly buys No at one minus the first outcome's bid", () => {
  const no = kellyMetrics({ bid: 0.7, ask: 0.72 }, 0.5, 1000);
  assert.equal(no.side, "No");
  assert.ok(no.entryPrice !== null && Math.abs(no.entryPrice - 0.3) < 1e-12);
  assert.equal(no.edgePp, 20);
  assert.equal(no.evPct, 66.7);
  assert.equal(no.fullKellyPct, 28.6);
  assert.equal(no.stakeHalf, 142.86);
  assert.equal(no.expectedProfitHalf, 95.24);
  assert.equal(no.maxProfitHalf, 333.33);
});

test("Kelly cannot substitute market probability for a missing or invalid quote", () => {
  for (const quote of [undefined, null, 0, 1, -0.01, 1.01, NaN, Infinity]) {
    const market = { ...row, probability: 0.5 };
    const yes = kellyMetrics({ ...market, bid: 0.45, ask: quote }, 0.6, 1000);
    const no = kellyMetrics({ ...market, bid: quote, ask: 0.55 }, 0.4, 1000);
    for (const result of [yes, no]) {
      assert.equal(result.side, "Unavailable");
      assert.equal(result.entryPrice, null);
      assert.equal(result.stakeFull, 0);
    }
  }
  assert.equal(kellyMetrics(row, 0.6, 1000).side, "Unavailable");
});

test("Kelly can use the quoted side alone even just beyond the spread", () => {
  assert.equal(kellyMetrics({ ask: 0.4 }, 0.401, 1000).side, "Yes");
  assert.equal(kellyMetrics({ bid: 0.7 }, 0.699, 1000).side, "No");
});

test("presets and spread helper filter markets accurately", () => {
  const tight: Market = {
    ...row,
    id: "20",
    probability: 0.5,
    bid: 0.495,
    ask: 0.502,
    end: day * 3,
  };
  assert.equal(spreadCents(tight), 0.7);
  assert.equal(applyPreset([row, tight], "contested").length, 1);
  assert.equal(applyPreset([row, tight], "tight").length, 1);
  assert.equal(applyPreset([row, tight], "closing", 10).length, 1);
});

test("trader analyzer computes edge score, drawdown, win rate, entry DNA and tags", () => {
  const res = analyzeTrader(
    {
      joinDate: 1700000000,
      takerTierName: "Diamond",
      attribution: {
        economicPnl: 120000,
        feesPaid: -15000,
        makerRebate: 18000,
        walletIncome: 22000,
        volumeUsdc: 1000000,
        tradeCount: 400,
      },
      balances: { totalCash: 80000 },
      cashflowSummary: {
        totalDeposited: 100000,
        totalWithdrawn: 140000,
        netDeposited: -40000,
        houseMoney: true,
      },
      equityCurve: [
        { timestamp: day, economicPnl: 0 },
        { timestamp: 2 * day, economicPnl: 50000 },
        { timestamp: 3 * day, economicPnl: 40000 },
        { timestamp: 4 * day, economicPnl: 90000 },
        { timestamp: 5 * day, economicPnl: 120000 },
      ],
      openPositions: [
        { value: 120000, avgPrice: 0.45, pnl: 10000, cost: 110000 },
      ],
      closedPositions: [
        { avgPrice: 0.2, pnl: 30000, firstEntryAt: 1000, lastEventAt: 11800 },
        { avgPrice: 0.5, pnl: 20000, firstEntryAt: 1000, lastEventAt: 19000 },
        { avgPrice: 0.8, pnl: -10000, firstEntryAt: 1000, lastEventAt: 15400 },
      ].flatMap((position) => Array(10).fill(position)),
    },
    1700000000 + day * 100,
  );
  assert.equal(res.totalEquity, 200000);
  assert.equal(res.cashSharePct, 40);
  assert.equal(res.cashOnCashRoiPct, 120);
  assert.equal(res.winRatePct, 66.7);
  assert.equal(res.profitFactor, 5);
  assert.equal(res.maxDrawdownUsd, 10000);
  assert.equal(res.profitableDaysPct, 75);
  assert.ok(res.edgeScore! >= 70 && res.edgeScore! <= 100);
  assert.ok(res.tags.includes("Deposits recovered"));
  assert.ok(res.tags.includes("Diamond tier"));
  assert.ok(res.tags.includes("Market maker"));
  assert.ok(res.tags.includes("Cash available"));
  assert.equal(formatHoldTime(0.5), "30m");
  assert.equal(formatHoldTime(12), "12.0h");
  assert.equal(formatHoldTime(72), "3.0d");
});

test("buildDailyFeeStats reconciles midnight snapshots, intraday updates, refunds and BPS to the cent", () => {
  // Exact midnight closing timestamps (Dec 27 00:00 closes Dec 26; Dec 28 00:00 closes Dec 27)
  // plus a live intraday snapshot on Dec 28 (15:14 UTC) with zero duplicate dates.
  const dec27Midnight = Date.UTC(2026, 11, 27) / 1000;
  const dec28Midnight = Date.UTC(2026, 11, 28) / 1000;
  const dec28Intraday = dec28Midnight + 15 * 3600 + 14 * 60;

  const stats = buildDailyFeeStats(
    [
      {
        timestamp: dec27Midnight,
        economicPnl: 1000,
        feesPaid: -100,
        feesGross: -150,
        feesRefunded: 50,
        makerRebate: 40,
        takerRebate: 10,
        rewardIncome: 20,
        yieldIncome: 5,
        referralIncome: 0,
        walletIncome: 75,
        volumeUsdc: 50000,
        tradeCount: 25,
      },
      {
        timestamp: dec28Midnight,
        economicPnl: 2500,
        feesPaid: -600,
        feesGross: -750,
        feesRefunded: 150,
        makerRebate: 340,
        takerRebate: 110,
        rewardIncome: 120,
        yieldIncome: 15,
        referralIncome: 0,
        walletIncome: 585,
        volumeUsdc: 250000,
        tradeCount: 125,
      },
      {
        timestamp: dec28Intraday,
        economicPnl: 3100,
        feesPaid: -850,
        feesGross: -1000,
        feesRefunded: 150,
        makerRebate: 540,
        takerRebate: 210,
        rewardIncome: 170,
        yieldIncome: 20,
        referralIncome: 0,
        walletIncome: 940,
        volumeUsdc: 350000,
        tradeCount: 175,
      },
    ],
    {
      feesPaid: -850,
      feesGross: -1000,
      feesRefunded: 150,
      makerRebate: 540,
      takerRebate: 210,
      rewardIncome: 170,
      yieldIncome: 20,
      referralIncome: 0,
      walletIncome: 940,
      volumeUsdc: 350000,
      tradeCount: 175,
    },
  );

  assert.equal(stats.days.length, 3);
  assert.equal(date(stats.days[0].dayTs, true), "Dec 26, 2026");
  assert.equal(date(stats.days[1].dayTs, true), "Dec 27, 2026");
  assert.equal(date(stats.days[2].dayTs, true), "Dec 28, 2026");
  assert.equal(stats.days[0].isPartialDay, false);
  assert.equal(stats.days[1].isPartialDay, false);
  assert.equal(stats.days[2].isPartialDay, true);

  assert.equal(stats.days[0].feesBurned, 100);
  assert.equal(stats.days[1].feesBurned, 500);
  assert.equal(stats.days[1].feesRefunded, 100);
  assert.equal(stats.days[1].makerRebate, 300);
  assert.equal(stats.days[1].takerRebate, 100);
  assert.equal(stats.days[1].lpReward, 100);
  assert.equal(stats.days[1].yieldIncome, 10);
  assert.equal(stats.days[1].totalIncentives, 510);
  assert.equal(stats.days[1].netFeeImpact, 10);
  assert.equal(stats.days[1].effectiveFeeBps, 25);
  assert.equal(stats.days[2].feesBurned, 250);
  assert.equal(stats.days[2].totalIncentives, 355);

  assert.equal(stats.totalBurned, 850);
  assert.equal(stats.totalGrossFees, 1000);
  assert.equal(stats.totalRefunded, 150);
  assert.equal(stats.burned7d, 850);
  assert.equal(stats.burned30d, 850);
  assert.equal(stats.totalIncentives, 940);
  assert.equal(stats.netFeeImpact, 90);
  assert.equal(stats.feeRecoveryPct, 110.6);
  assert.equal(stats.activeFeeDays, 3);
  assert.equal(stats.peakBurnDay?.dayTs, Date.UTC(2026, 11, 27) / 1000);
  assert.equal(stats.peakBurnDay?.amount, 500);
  assert.equal(stats.reconciledDiffUsd, 0);
});

test("median hold uses both middle values and unbounded profit factor isn't capped", () => {
  const trader = analyzeTrader({
    joinDate: null,
    takerTierName: "",
    attribution: {
      economicPnl: 10,
      feesPaid: 0,
      makerRebate: 0,
      walletIncome: 0,
      volumeUsdc: 100,
      tradeCount: 2,
    },
    balances: null,
    cashflowSummary: {
      totalDeposited: 100,
      totalWithdrawn: 0,
      netDeposited: 100,
      houseMoney: false,
      truncated: true,
    },
    openPositions: [],
    equityCurve: [],
    closedPositions: [
      { avgPrice: 0.5, pnl: 5, firstEntryAt: 1000, lastEventAt: 4600 },
      { avgPrice: 0.5, pnl: 5, firstEntryAt: 1000, lastEventAt: 11800 },
    ],
  });
  assert.equal(trader.medianHoldHours, 2);
  assert.equal(trader.profitFactor, Infinity);
  assert.equal(trader.cashOnCashRoiPct, null);
});

test("daily fee peak compares source amounts before rounding to cents", () => {
  const zero = { economicPnl: 0, walletIncome: 0, volumeUsdc: 0 };
  const stats = buildDailyFeeStats([
    { ...zero, timestamp: day * 2, feesPaid: -10.004 },
    { ...zero, timestamp: day * 3, feesPaid: -20.005 },
  ]);
  assert.equal(stats.peakBurnDay?.dayTs, day);
});

test("refund-only days and tiny charges stay in the daily totals", () => {
  const base = { economicPnl: 0, walletIncome: 0, volumeUsdc: 0 };
  const stats = buildDailyFeeStats([
    { ...base, timestamp: day, feesPaid: -10, feesGross: -10 },
    {
      ...base,
      timestamp: day * 2,
      feesPaid: -8.25,
      feesGross: -10,
      feesRefunded: 1.75,
    },
    {
      ...base,
      timestamp: day * 3,
      feesPaid: -8.2504,
      feesGross: -10.0004,
      feesRefunded: 1.75,
    },
  ]);
  assert.equal(stats.days[1].feesBurned, -1.75);
  assert.equal(stats.days[1].netFeeImpact, 1.75);
  assert.equal(stats.days[2].feesBurned, 0.0004);
  assert.equal(stats.activeFeeDays, 2);
  assert.equal(stats.avgBurnPerActiveDay, 5.0002);
  assert.equal(stats.reconciledDiffUsd, 0);
  const rows = feeLedger(stats.days);
  assert.deepEqual(
    rows.map((d) => d.feesBurned),
    [0.0004, -1.75, 10],
  );
  const exported = dailyFeeExport(rows);
  assert.equal(exported[0].length, exported[1].length);
  assert.equal(exported[1][1], 0.0004);
  assert.equal(exported[2][1], -1.75);
  assert.equal(exported[2][3], 1.75);
  assert.equal(exported[2][10], 1.75);
  assert.match(csv(exported), /"1970-01-02","-1.75","0","1.75"/);
});

test("reconciliation compares cents without floating point drift", () => {
  const stats = buildDailyFeeStats([
    {
      timestamp: day,
      economicPnl: 0,
      feesPaid: -0.02,
      walletIncome: 0,
      volumeUsdc: 0,
    },
    {
      timestamp: day * 2,
      economicPnl: 0,
      feesPaid: -2.675,
      walletIncome: 0,
      volumeUsdc: 0,
    },
  ]);
  assert.equal(stats.reconciledDiffUsd, 0);
  assert.equal(stats.totalBurned, 2.68);
  assert.equal(stats.totalGrossFees, 2.68);
  assert.equal(stats.burned7d, 2.68);
});

test("daily averages use only observed fee days even when the all-time feed has moved on", () => {
  const attrs = {
    feesPaid: -240,
    tradeCount: 1,
    makerRebate: 0,
    takerRebate: 0,
    rewardIncome: 0,
    yieldIncome: 0,
    referralIncome: 0,
    walletIncome: 0,
    volumeUsdc: 20,
  };
  const stats = buildDailyFeeStats(
    [{ ...attrs, timestamp: day, economicPnl: 0, feesPaid: -2 }],
    attrs,
  );
  assert.equal(stats.avgBurnPerActiveDay, 2);
  assert.equal(stats.reconciledDiffUsd, 238);
});

test("entry proportions stay nonnegative and small settled positions count", () => {
  const trader = analyzeTrader({
    joinDate: null,
    takerTierName: "",
    attribution: {
      economicPnl: 0,
      feesPaid: 0,
      makerRebate: 0,
      walletIncome: 0,
      volumeUsdc: 0,
      tradeCount: 8,
    },
    balances: null,
    cashflowSummary: {
      totalDeposited: 0,
      totalWithdrawn: 0,
      netDeposited: 0,
      houseMoney: false,
    },
    openPositions: [],
    equityCurve: [],
    closedPositions: Array.from({ length: 8 }, (_, i) => ({
      avgPrice: i === 0 ? 0.1 : 0.9,
      pnl: i === 0 ? 0.01 : -0.01,
    })),
  });
  assert.equal(trader.midPct, 0);
  assert.equal(trader.longshotPct + trader.favoritePct, 100);
  assert.equal(trader.winRatePct, 12.5);
  assert.equal(trader.wins, 1);
  assert.equal(trader.losses, 7);
});

test("an invalid order book level never prevents a valid fill", () => {
  const fill = simulateExecution(
    [
      [0, 3],
      [0.2, 0],
      [0.3, NaN],
      [0.4, 100],
      [1.1, 200],
    ],
    60,
    "buy",
  );
  assert.equal(fill?.filledUsd, 40);
  assert.equal(fill?.bestPrice, 0.4);
  assert.equal(fill?.unfilledUsd, 20);
  assert.equal(fill?.impactPp, 0);
  assert.equal(simulateExecution([[0.5, 1]], Infinity, "sell"), null);
});

test("intraday checkpoints count once per UTC day and partial balances do not produce badges", () => {
  const trader = analyzeTrader({
    joinDate: null,
    takerTierName: "",
    attribution: {
      economicPnl: 3,
      feesPaid: 0,
      makerRebate: 0,
      walletIncome: 0,
      volumeUsdc: 0,
      tradeCount: 0,
    },
    balances: { totalCash: 45000 },
    openTruncated: true,
    cashflowSummary: {
      totalDeposited: 100,
      totalWithdrawn: 200,
      netDeposited: -100,
      houseMoney: true,
      truncated: true,
    },
    equityCurve: [
      { timestamp: day, economicPnl: 1 },
      { timestamp: day + 100, economicPnl: 2 },
      { timestamp: day * 2, economicPnl: 2.1 },
      { timestamp: day * 3, economicPnl: 1.99 },
      { timestamp: day * 4, economicPnl: 3 },
    ],
    openPositions: [],
    closedUnavailable: true,
    closedPositions: Array.from({ length: 5 }, () => ({
      avgPrice: 0.1,
      pnl: 10,
      firstEntryAt: 1,
      lastEventAt: 3601,
    })),
  });
  assert.equal(trader.profitableDaysPct, 66.7);
  assert.equal(trader.winRatePct, null);
  assert.equal(trader.medianHoldHours, null);
  assert.equal(trader.avgEntryPrice, null);
  assert.equal(trader.cashSharePct, null);
  assert.equal(trader.cashOnCashRoiPct, null);
  assert.deepEqual(trader.tags, []);
});

test("incentive shares always sum to 100 for nonempty balances", () => {
  for (const parts of [
    [1, 1, 1, 0],
    [1, 7, 0, 0],
    [0.001, 0.008, 0.003, 0.005],
  ]) {
    const shares = percentageParts(parts);
    assert.equal(
      shares.reduce((a, b) => a + b, 0),
      100,
    );
    assert.ok(shares.every((share) => share >= 0));
  }
  assert.deepEqual(percentageParts([0, 0, 0, 0]), [0, 0, 0, 0]);
});

test("gaps in cumulative fees stay grouped and never become a peak day", () => {
  const point = { economicPnl: 0, volumeUsdc: 10 };
  const stats = buildDailyFeeStats([
    { ...point, timestamp: day, feesPaid: -4, walletIncome: 2 },
    { ...point, timestamp: day * 4, feesPaid: -44, walletIncome: 32 },
    { ...point, timestamp: day * 5, feesPaid: -49, walletIncome: 35 },
  ]);
  assert.equal(stats.peakBurnDay?.amount, 5);
  assert.equal(stats.peakIncentiveDay?.amount, 3);
  assert.equal(stats.activeFeeDays, 2);
  assert.equal(stats.avgBurnPerActiveDay, 4.5);
  assert.equal(stats.burned7d, 49);
  assert.equal(stats.incentives7d, 35);
  assert.equal(stats.reconciledDiffUsd, 0);
  assert.equal(stats.days[1].startTs, day);
  assert.equal(stats.days[1].feesBurned, 40);
  const rows = dailyFeeExport(stats.days);
  assert.equal(rows[2][15], "Grouped");
  assert.equal(rows[2][16], "1970-01-02T00:00:00.000Z");
  assert.equal(rows[2][17], "1970-01-05T00:00:00.000Z");
});

test("rolling windows never assign a cross-boundary interval to a single period", () => {
  const zero = { economicPnl: 0, volumeUsdc: 0, walletIncome: 0 };
  const stats = buildDailyFeeStats([
    { ...zero, timestamp: day, feesPaid: 0 },
    { ...zero, timestamp: day * 10, feesPaid: -70, walletIncome: 10 },
  ]);
  assert.equal(stats.burned7d, null);
  assert.equal(stats.incentives7d, null);
  assert.equal(stats.burned30d, 70);
  assert.equal(stats.incentives30d, 10);
  assert.equal(stats.peakBurnDay, null);
  assert.equal(stats.activeFeeDays, 0);
  assert.equal(stats.reconciledDiffUsd, 0);
  const partial = buildDailyFeeStats([
    { ...zero, timestamp: day + 100, feesPaid: -1 },
    { ...zero, timestamp: day * 3, feesPaid: -101 },
  ]);
  assert.equal(partial.days[1].startTs, day + 100);
  assert.equal(partial.peakBurnDay?.amount, 1);
});

test("chart selection handles irregular gaps, ties and edges without a linear scan", () => {
  const values = Array.from({ length: 3000 }, (_, i) => i * i);
  for (const x of [-10, 0, 0.5, 1, 5, 9.2, 720.8, 9999, 9000001]) {
    const distances = values.map((value) => Math.abs(x - value));
    let calls = 0;
    const index = closestPoint(values, x, (value) => {
      calls++;
      return value;
    });
    assert.equal(index, distances.lastIndexOf(Math.min(...distances)));
    assert.ok(calls <= 24);
  }
  assert.equal(closestPoint([], 1, Number), -1);
});

test("analyzeTrader sorts out-of-order equity points before computing peak and drawdown", () => {
  const res = analyzeTrader({
    joinDate: null,
    takerTierName: "",
    attribution: {
      economicPnl: 80,
      feesPaid: 0,
      makerRebate: 0,
      walletIncome: 0,
      volumeUsdc: 1000,
      tradeCount: 10,
    },
    balances: null,
    cashflowSummary: {
      totalDeposited: 100,
      totalWithdrawn: 0,
      netDeposited: 100,
      houseMoney: false,
    },
    equityCurve: [
      { timestamp: day * 3, economicPnl: 80 },
      { timestamp: day * 1, economicPnl: 150 },
      { timestamp: day * 2, economicPnl: 50 },
    ],
    openPositions: [],
    closedPositions: [],
  });
  assert.equal(res.peakEquity, 150);
  assert.equal(res.maxDrawdownUsd, 100);
  assert.equal(res.currentDrawdownUsd, 70);
});

const quietTrader = {
  joinDate: null,
  takerTierName: "",
  attribution: {
    economicPnl: 5000,
    feesPaid: 0,
    makerRebate: null,
    walletIncome: null,
    volumeUsdc: null,
    tradeCount: null,
  },
  balances: null,
  cashflowSummary: {
    totalDeposited: 0,
    totalWithdrawn: 0,
    netDeposited: 0,
    houseMoney: false,
  },
  equityCurve: [],
  openPositions: [],
};

test("edge score needs a minimum record and counts a short one for less", () => {
  const wins = (n: number) =>
    analyzeTrader({
      ...quietTrader,
      closedPositions: Array.from({ length: n }, () => ({
        avgPrice: 0.5,
        pnl: 10,
      })),
    });
  assert.equal(wins(9).edgeScore, null);
  assert.equal(wins(9).winRatePct, 100);
  const short = wins(10);
  const long = wins(150);
  assert.ok(short.edgeScore! < long.edgeScore!);
  assert.equal(
    Math.round(long.edgeParts.reduce((sum, part) => sum + part.points, 0)),
    long.edgeScore,
  );
});

test("closed statistics skip the cut-off second, and an unknown period hides them", () => {
  const closedPositions = [
    { avgPrice: 0.5, pnl: 10, lastEventAt: 300 },
    { avgPrice: 0.5, pnl: 0, lastEventAt: 260 },
    { avgPrice: 0.5, pnl: null, lastEventAt: 255 },
    { avgPrice: 0.5, pnl: -10, lastEventAt: 250 },
    { avgPrice: 0.5, pnl: 10, lastEventAt: 200 },
  ];
  const known = analyzeTrader({
    ...quietTrader,
    closedPositions,
    closedSince: 200,
  });
  assert.equal(known.winRatePct, 50);
  assert.equal(known.profitFactor, 1);
  assert.deepEqual(known.closedSample, {
    decided: 2,
    neutral: 1,
    unscored: 1,
    excluded: 1,
    from: 250,
    to: 300,
  });
  const unknown = analyzeTrader({
    ...quietTrader,
    closedPositions,
    closedEdgeUnknown: true,
  });
  assert.equal(unknown.winRatePct, null);
  assert.equal(unknown.profitFactor, null);
  assert.equal(unknown.payoffRatio, null);
  assert.equal(unknown.edgeScore, null);
});

test("the UTC day in progress stays out of the profitable day share", () => {
  const equityCurve = [
    { timestamp: day, economicPnl: 1 },
    { timestamp: day * 2, economicPnl: 2 },
    { timestamp: day * 3, economicPnl: 3 },
    { timestamp: day * 4, economicPnl: 2 },
  ];
  const share = (points: typeof equityCurve) =>
    analyzeTrader({ ...quietTrader, equityCurve: points, closedPositions: [] })
      .profitableDaysPct;
  assert.equal(share(equityCurve), 66.7);
  assert.equal(
    share([...equityCurve, { timestamp: day * 4 + 60, economicPnl: 9 }]),
    66.7,
  );
});

test("only intervals between two closed UTC days count as profitable days", () => {
  const share = (...points: [number, number | null][]) =>
    analyzeTrader({
      ...quietTrader,
      closedPositions: [],
      equityCurve: points.map(([days, economicPnl]) => ({
        timestamp: day * days,
        economicPnl,
      })),
    }).profitableDaysPct;
  // Nothing before the first reading shows how its own day went.
  assert.equal(share([1, 100], [2, 90], [3, 80], [4, 70]), 0);
  assert.equal(share([1, 100], [2, 90], [3, 80]), null);
  // The reading at noon on day 4 closes nothing, so three days up make 100%.
  assert.equal(share([1, 1], [2, 2], [3, 3], [4, 4], [4.5, 1], [6, 9]), 100);
  assert.equal(share([1, 1], [2, 2], [2.5, 1], [4, 0]), null);
  // An unknown day leaves both of its neighbours without a comparable change.
  assert.equal(
    share([1, 1], [2, 2], [3, null], [4, 0], [5, 1], [6, 2], [7, 1]),
    75,
  );
  assert.equal(share([1, null], [2, -9], [3, 1], [4, 2], [5, 3]), 100);
});

test("unknown PnL or fees leave the other half of the profile usable", () => {
  const equityCurve = [
    { timestamp: day, economicPnl: 10 },
    { timestamp: day * 2, economicPnl: null },
    { timestamp: day * 3, economicPnl: 4 },
  ];
  const trader = (attribution: object) =>
    analyzeTrader({
      ...quietTrader,
      attribution: { ...quietTrader.attribution, ...attribution },
      cashflowSummary: { ...quietTrader.cashflowSummary, totalDeposited: 100 },
      closedPositions: Array.from({ length: 20 }, () => ({
        avgPrice: 0.5,
        pnl: 1,
      })),
      equityCurve,
    });
  const noFees = trader({ feesPaid: null, walletIncome: 5 });
  assert.equal(noFees.netFeeDelta, null);
  assert.equal(noFees.cashOnCashRoiPct, 5000);
  assert.equal(noFees.peakEquity, 10);
  assert.equal(noFees.maxDrawdownUsd, 6);
  assert.notEqual(noFees.edgeScore, null);
  const noPnl = trader({ economicPnl: null, feesPaid: -2, walletIncome: 5 });
  assert.equal(noPnl.netFeeDelta, 3);
  assert.equal(noPnl.cashOnCashRoiPct, null);
  assert.equal(noPnl.edgeScore, null);
  assert.equal(noPnl.winRatePct, 100);
});

test("a day without a fee total keeps its rewards, and the reverse", () => {
  const point = (i: number, metrics = {}) => ({
    timestamp: day * i,
    economicPnl: i,
    feesPaid: -i,
    walletIncome: 2 * i,
    volumeUsdc: 100 * i,
    ...metrics,
  });
  const points = [
    point(1),
    point(2, { feesPaid: null }),
    point(3, { economicPnl: null }),
    point(4),
  ];
  const totals = {
    feesPaid: -4,
    makerRebate: null,
    takerRebate: null,
    rewardIncome: null,
    yieldIncome: null,
    referralIncome: null,
    walletIncome: 8,
    volumeUsdc: 400,
    tradeCount: null,
  };
  const stats = buildDailyFeeStats(points, totals);
  assert.deepEqual(
    stats.days.map((d) => [d.feesBurned, d.totalIncentives, d.dailyPnl]),
    [
      [1, 2, 1],
      [null, 2, 1],
      [null, 2, null],
      [1, 2, null],
    ],
  );
  assert.equal(stats.days[1].cumFeesBurned, null);
  assert.equal(stats.days[1].netFeeImpact, null);
  assert.equal(stats.days[1].effectiveFeeBps, null);
  assert.equal(stats.incentives7d, 8);
  assert.equal(stats.burned7d, null);
  assert.equal(stats.totalBurned, 4);
  assert.equal(stats.activeFeeDays, 2);
  assert.equal(stats.reconciledDiffUsd, null);
  assert.equal(feeLedger(stats.days).length, 4);
  const unknown = buildDailyFeeStats(points, { ...totals, feesPaid: null });
  assert.equal(unknown.totalBurned, null);
  assert.equal(unknown.totalGrossFees, null);
  assert.equal(unknown.netFeeImpact, null);
  assert.equal(unknown.feeRecoveryPct, null);
  assert.equal(unknown.effectiveFeeBps, null);
  assert.equal(unknown.totalIncentives, 8);
});

test("positions without PnL stay out of the total and its cost basis", () => {
  const row = (pnl: number | null, cost: number) => ({ value: 50, cost, pnl });
  assert.deepEqual(openTotals([row(10, 100), row(null, 900)]), {
    value: 100,
    pnl: 10,
    roi: 10,
    priced: 1,
  });
  assert.deepEqual(openTotals([row(null, 900)]), {
    value: 50,
    pnl: null,
    roi: null,
    priced: 0,
  });
  assert.equal(openTotals([]).pnl, 0);
});

test("a missing counter leaves its own deltas unknown and its neighbours intact", () => {
  const point = (i: number, metrics = {}) => ({
    timestamp: day * i,
    economicPnl: i,
    feesPaid: -i,
    makerRebate: i,
    walletIncome: i,
    volumeUsdc: 100 * i,
    tradeCount: i,
    ...metrics,
  });
  const stats = buildDailyFeeStats([
    point(1),
    point(2, { makerRebate: null, walletIncome: null }),
    point(3),
    point(4),
  ]);
  assert.deepEqual(
    stats.days.map((d) => d.makerRebate),
    [1, null, null, 1],
  );
  assert.deepEqual(
    stats.days.map((d) => d.totalIncentives),
    [1, null, null, 1],
  );
  assert.deepEqual(
    stats.days.map((d) => d.feesBurned),
    [1, 1, 1, 1],
  );
  assert.deepEqual(
    stats.days.map((d) => d.volumeUsdc),
    [100, 100, 100, 100],
  );
  assert.equal(stats.burned7d, 4);
  assert.equal(stats.incentives7d, null);
  assert.equal(stats.totalIncentives, 4);
});

test("running net follows the feed order inside one second", () => {
  const cashflows = [
    { timestamp: 20, type: "WITHDRAWAL", amount: 30 },
    { timestamp: 10, type: "WITHDRAWAL", amount: 70 },
    { timestamp: 10, type: "DEPOSIT", amount: 100 },
  ];
  assert.deepEqual(
    runningNet(cashflows).map(({ net }) => net),
    [100, 30, 0],
  );
});

test("Kelly gives no signal on a crossed quote", () => {
  for (const fair of [0.1, 0.9]) {
    const calc = kellyMetrics({ bid: 0.6, ask: 0.55 }, fair, 1000);
    assert.equal(calc.crossed, true);
    assert.equal(calc.side, "Unavailable");
    assert.equal(calc.stakeFull, 0);
  }
  assert.equal(kellyMetrics({ bid: 0.55, ask: 0.55 }, 0.9, 1000).side, "Yes");
});

test("a position listed as both open and redeemable enters the odds mix once", () => {
  const row = (avgPrice: number | null, fields = {}) => ({
    title: "Final",
    conditionId: "c1",
    outcome: "Yes",
    avgPrice,
    value: 10,
    cost: 5,
    pnl: 5,
    ...fields,
  });
  const entries = (open: object[], closed: object[]) => {
    const trader = analyzeTrader({
      ...quietTrader,
      openPositions: open as ReturnType<typeof row>[],
      closedPositions: closed as ReturnType<typeof row>[],
    });
    return [trader.avgEntryPrice, trader.longshotPct, trader.favoritePct];
  };
  const shared = row(0.1, { tokenId: "7" });
  const other = row(0.9, { tokenId: "8", outcome: "No" });
  assert.deepEqual(entries([shared], [shared, other]), [0.5, 50, 50]);
  // Without a token the market and side identify the position.
  assert.deepEqual(
    entries([row(0.1)], [row(0.1), row(0.9, { outcome: "No" })]),
    [0.5, 50, 50],
  );
  // One copy may lack its entry price, and an unknown side matches nothing.
  assert.deepEqual(
    entries([row(null, { tokenId: "7" })], [shared, other]),
    [0.5, 50, 50],
  );
  assert.deepEqual(
    entries([row(0.1, { outcome: null })], [row(0.9, { outcome: null })]),
    [0.5, 50, 50],
  );
  const trader = analyzeTrader({
    ...quietTrader,
    openPositions: [shared],
    closedPositions: [shared, other],
  });
  assert.equal(trader.openValue, 10);
  assert.equal(trader.wins, 2);
});
