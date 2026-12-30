import type { Page } from "@playwright/test";

export async function mockLiveFeeds(
  page: Page,
  days = 0,
  profile = {},
  streaming = false,
) {
  const wallet = "0x3333333333333333333333333333333333333333";
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  await page.route("**/api/markets**", (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/markets")
      return route.fulfill({
        json: {
          ...demo,
          markets: demo.markets.map((m: { id: string }) => ({
            ...m,
            token: streaming ? m.id : null,
          })),
          source: "live",
        },
      });
    if (path === "/api/markets/flow")
      return route.fulfill({
        json: [
          {
            timestamp: demo.timestamp,
            price: 0.55,
            size: 10000,
            notional: 5500,
            side: "BUY",
            outcome: "Yes",
            title: demo.markets[0].question,
            slug: "test",
            eventSlug: demo.markets[0].event,
            conditionId: demo.markets[0].condition ?? "",
            icon: "",
            wallet,
            trader: "SharpFlow",
          },
        ],
      });
    if (path === "/api/markets/leaderboard")
      return route.fulfill({
        json: [
          {
            rank: 1,
            wallet,
            name: "SharpFlow",
            pnl: 95000,
            volume: 320000,
            roi: 0.2968,
            verified: false,
            xUsername: "sharpflow",
          },
        ],
      });
    if (path === "/api/markets/profiles/search")
      return route.fulfill({
        json: [
          {
            wallet,
            name: "SharpFlow",
            pseudonym: "Swift-Owl",
            bio: "",
            verified: false,
          },
        ],
      });
    if (path === "/api/markets/winners")
      return route.fulfill({
        json: [
          {
            rank: 1,
            wallet,
            name: "SharpFlow",
            eventTitle: "Biggest Test Event",
            eventSlug: "biggest-test-event",
            pnl: 80000,
            initialValue: 20000,
            finalValue: 100000,
            multiple: 5,
            resolvedAt: demo.timestamp,
          },
        ],
      });
    if (path.endsWith("/profile")) {
      const address = path.split("/")[4];
      return route.fulfill({
        json: {
          wallet: address,
          name: address === wallet ? "SharpFlow" : "Desk " + address.slice(-1),
          pseudonym: "Swift-Owl",
          bio: "",
          verified: false,
          xUsername: "sharpflow",
          takerTier: 5,
          takerTierName: "Diamond",
          weightedVolume: 2400000,
          joinDate: demo.timestamp - 86400 * 60,
          views: 4200,
          marketsTraded: 38,
          biggestWin: 80000,
          attribution: {
            economicPnl: 95000,
            realizedPnl: 90000,
            realizedLpPnl: 450,
            unrealizedPnl: 5000,
            tradePnl: 96000,
            feesPaid: days ? -((days * (days + 1)) / 2 + 0.03) : -4000,
            feesGross: -4500,
            feesRefunded: 500,
            makerRebate: 2500,
            takerRebate: 500,
            rewardIncome: 1200,
            yieldIncome: 80,
            referralIncome: 0,
            sponsoredIncome: 1280,
            walletIncome: 4280,
            volumeUsdc: 320000,
            shareVolume: 640000,
            tradeCount: 240,
          },
          balances: { pusd: 45000, usdce: 0, usdc: 0, totalCash: 45000 },
          cashflowSummary: {
            totalDeposited: 50000,
            totalWithdrawn: 75000,
            netDeposited: -25000,
            depositCount: 2,
            withdrawalCount: 1,
            firstDepositAt: demo.timestamp - 86400 * 50,
            lastDepositAt: demo.timestamp - 86400 * 10,
            largestDeposit: 30000,
            largestWithdrawal: 75000,
            avgDeposit: 25000,
            houseMoney: true,
            truncated: false,
          },
          cashflows: [
            {
              timestamp: demo.timestamp - 86400 * 5,
              type: "WITHDRAWAL",
              amount: 75000,
              txHash: "0xabc12345",
            },
            {
              timestamp: demo.timestamp - 86400 * 10,
              type: "DEPOSIT",
              amount: 30000,
              txHash: "0xdef67890",
            },
          ],
          payouts: [
            {
              timestamp: demo.timestamp - 86400,
              type: "REWARD",
              amount: 1200,
              txHash: "0xrew99887",
            },
            {
              timestamp: demo.timestamp - 86400 * 2,
              type: "MAKER_REBATE",
              amount: 2500,
              txHash: "0xmak11223",
            },
          ],
          payoutsTruncated: false,
          equityCurve: days
            ? Array.from({ length: days }, (_, i) => ({
                timestamp: Date.UTC(2026, 0, i + 2) / 1000,
                economicPnl: i + 1,
                realizedPnl: i + 1,
                unrealizedPnl: 0,
                feesPaid: -(((i + 1) * (i + 2)) / 2),
                walletIncome: 2 * (i + 1),
                makerRebate: 2 * (i + 1),
                volumeUsdc: 1000 * (i + 1),
                tradeCount: i + 1,
              }))
            : [
                {
                  timestamp: Math.floor(demo.timestamp / 86400) * 86400 - 86400,
                  economicPnl: 40000,
                  realizedPnl: 38000,
                  unrealizedPnl: 2000,
                  feesPaid: -1500,
                  feesGross: -1700,
                  feesRefunded: 200,
                  makerRebate: 1000,
                  takerRebate: 200,
                  rewardIncome: 500,
                  yieldIncome: 30,
                  walletIncome: 1730,
                  volumeUsdc: 120000,
                  tradeCount: 90,
                },
                {
                  timestamp: Math.floor(demo.timestamp / 86400) * 86400,
                  economicPnl: 95000,
                  realizedPnl: 90000,
                  unrealizedPnl: 5000,
                  feesPaid: -4000,
                  feesGross: -4500,
                  feesRefunded: 500,
                  makerRebate: 2500,
                  takerRebate: 500,
                  rewardIncome: 1200,
                  yieldIncome: 80,
                  walletIncome: 4280,
                  volumeUsdc: 320000,
                  tradeCount: 240,
                },
              ],
          openPositions: [
            {
              title: demo.markets[0].question,
              outcome: "Yes",
              eventSlug: demo.markets[0].event,
              conditionId: "c1",
              icon: "",
              size: 4000,
              avgPrice: 0.4,
              currentPrice: 0.55,
              cost: 1600,
              value: 2200,
              pnl: 600,
              pnlPct: 37.5,
              realizedPnl: 0,
              endDate: "2026-12-31",
            },
          ],
          closedPositions: [
            {
              title: "Closed Test Market",
              outcome: "Yes",
              eventSlug: "closed-test",
              conditionId: "c2",
              icon: "",
              size: 10000,
              avgPrice: 0.3,
              currentPrice: 1,
              cost: 3000,
              value: 0,
              pnl: 7000,
              pnlPct: 233.3,
              realizedPnl: 7000,
              endDate: "2026-12-01",
              firstEntryAt: demo.timestamp - 86400 * 20,
              lastEventAt: demo.timestamp - 86400 * 18,
            },
          ],
          ...profile,
        },
      });
    }
    if (path.startsWith("/api/markets/wallet/"))
      return route.fulfill({
        json: [
          {
            title: demo.markets[0].question,
            outcome: "Yes",
            eventSlug: demo.markets[0].event,
            conditionId: "c1",
            icon: "",
            size: 4000,
            avgPrice: 0.4,
            currentPrice: 0.55,
            cost: 1600,
            value: 2200,
            pnl: 600,
            pnlPct: 37.5,
            realizedPnl: 0,
            endDate: "2026-12-31",
          },
        ],
      });
    if (path.endsWith("/book"))
      return route.fulfill({
        json: {
          bids: [
            [0.54, 5000],
            [0.53, 8000],
          ],
          timestampMs: demo.timestamp * 1000,
          asks: [
            [0.55, 4000],
            [0.57, 10000],
          ],
          timestamp: demo.timestamp,
        },
      });
    if (path.endsWith("/holders"))
      return route.fulfill({
        json: {
          openInterest: 450000,
          yes: [{ wallet, name: "SharpFlow", amount: 12000, verified: false }],
          no: [],
        },
      });
    if (path.endsWith("/history")) return route.fulfill({ json: [] });
    return route.fulfill({ json: [] });
  });
}
