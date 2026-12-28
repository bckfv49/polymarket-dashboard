import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
});
test("keyboard search, zero hits, probability filters and export", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  const input = page.getByRole("textbox", { name: "Search markets" });
  await expect(input).toBeVisible();
  await page.keyboard.press("/");
  await expect(input).toBeFocused();
  await input.fill("not a market [");
  await expect(page.getByText("No matches")).toBeVisible();
  await page.keyboard.press("Escape");
  await input.fill("bitcoin");
  await page.getByRole("button", { name: /Filters/ }).click();
  await page.getByLabel("Min probability").fill("10");
  await page.getByRole("button", { name: "Apply filters" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const body = readFileSync(await (await download).path(), "utf8");
  expect(body).toContain("Bitcoin");
  expect(body).not.toContain("Chelsea");
});
test("watchlist persists locally and opens hourly prices", async ({ page }) => {
  await page.goto("/?sample=1");
  await page.locator(".market-panel .star").click();
  await page.reload();
  await page.locator("nav").getByText("Watchlist").click();
  await expect(page.locator(".row-title")).toHaveCount(1);
  await page.locator(".row-title").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Timestamp (UTC)")).toBeVisible();
  await dialog.getByRole("button", { name: "24H", exact: true }).click();
  await expect(dialog.locator("tbody tr").first()).toBeVisible();
  expect(await dialog.locator("tbody tr").count()).toBeLessThanOrEqual(26);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await page.locator(".market-panel .star").click();
  await expect(page.getByText("Your watchlist is empty")).toBeVisible();
});
test("compare, navigate chart, switch to landscape and open a market", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  await page.getByRole("button", { name: "Compare markets" }).click();
  await page.locator(".picker-list button").first().click();
  await expect(page.locator("path.series")).toHaveCount(2);
  await page.getByRole("slider").press("Home");
  await expect(page.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
  await page.getByRole("button", { name: "Landscape" }).click();
  await page.getByRole("button", { name: "Conviction" }).click();
  await expect(page.locator(".diverging").first()).toBeVisible();
  await page.locator(".map-value").click();
  await expect(page.getByRole("dialog")).toBeVisible();
});
test("Enter opens catalog results and keeps the dialog open", async ({
  page,
}) => {
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  await page.route("**/api/markets**", (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split("/")[3];
    if (!id) return route.fulfill({ json: { ...demo, source: "live" } });
    if (id === "search") return route.fulfill({ json: [demo.markets[0]] });
    if (url.pathname.endsWith("/history")) return route.fulfill({ json: [] });
    return route.fulfill({
      json: {
        bids: [[0.4, 10]],
        asks: [[0.45, 100]],
        timestamp: demo.timestamp,
      },
    });
  });
  await page.goto("/");
  const field = page.getByRole("textbox", { name: "Search markets" });
  await field.fill("fed");
  await field.press("Enter");
  await page.locator("dialog .picker-list button").first().click();
  await expect(page.locator(".depth").getByText("40¢")).toBeVisible();
});
test("phone layout keeps categories legible and rows in bounds", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  await page.locator(".row-title").first().waitFor();
  for (const width of [320, 390, 600, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator(".categories")).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);
    expect(
      await page
        .locator(".categories button")
        .evaluateAll((nodes) =>
          nodes.every((el) => el.clientWidth >= el.scrollWidth),
        ),
    ).toBe(true);
    expect(
      await page
        .locator(".table-section")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2);
  }
});

test("liquidity and closing window persist only when requested", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  await page.getByRole("button", { name: /Filters/ }).click();
  await page.getByLabel("Minimum liquidity").selectOption("50000");
  await page.getByLabel("Closing within").selectOption("30");
  await page.getByLabel("Use these filters on startup").check();
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page.reload();
  await page.getByRole("button", { name: /Filters/ }).click();
  await expect(page.getByLabel("Minimum liquidity")).toHaveValue("50000");
  await expect(page.getByLabel("Closing within")).toHaveValue("30");
});

test("trigger and clear a local price alert on quote refresh", async ({
  page,
}) => {
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  const market = { ...demo.markets[0], probability: 0.45 };
  await page.route("**/api/markets**", (route) =>
    route.fulfill({
      json: route.request().url().includes("history")
        ? []
        : { ...demo, markets: [market], source: "live" },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Set price alert" }).click();
  await page.getByLabel("Target probability").fill("50");
  await page.getByRole("button", { name: "Save alert" }).click();
  await expect(page.locator(".alert-toast")).toHaveCount(0);
  market.probability = 0.51;
  await page.getByRole("button", { name: "Refresh data" }).click();
  await expect(page.locator(".alert-toast")).toContainText("1 triggered");
  await page.locator(".alert-toast").click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".alert-toast")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".alarm b")).toHaveText("1");
  await expect(page.locator(".alert-toast")).toHaveCount(0);
  await page.getByRole("button", { name: "Price alerts" }).click();
  await expect(page.getByRole("dialog")).toContainText("Triggered");
  await page.getByRole("button", { name: /Delete alert/ }).click();
  await expect(page.getByText("Use the bell", { exact: false })).toBeVisible();
});

test("sparklines load as the trend column enters the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?sample=1");
  await expect(page.locator(".series").first()).toBeVisible();
  await expect(page.locator(".row-title").first()).toBeVisible();
  await expect(page.locator("svg.spark")).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 1040 });
  await expect(page.locator("svg.spark").first()).toBeVisible();
  await page.locator(".row-title").last().scrollIntoViewIfNeeded();
  await expect(
    page.locator(".markets tbody tr").last().locator("svg.spark"),
  ).toBeVisible();
});

test("command palette, odds format toggle, presets and Kelly calculator work", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  await expect(page.locator(".row-title").first()).toBeVisible();
  await page.getByRole("button", { name: /Odds format/ }).click();
  await expect(
    page.getByRole("button", { name: "Odds format ¢" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Odds format/ }).click();
  await expect(
    page.getByRole("button", { name: "Odds format Dec" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Contested 35–65%" }).click();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).not.toBeVisible();
  await page.locator(".row-title").first().click();
  const detail = page.getByRole("dialog", { name: "Market details" });
  await detail.getByRole("button", { name: "Calculator", exact: true }).click();
  await expect(detail.getByText("Half Kelly (balanced)")).toBeVisible();
});

test("flow tape, traders leaderboard, wallet inspector and depth simulator render live feeds", async ({
  page,
}) => {
  const wallet = "0x3333333333333333333333333333333333333333";
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  await page.route("**/api/markets**", (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/markets")
      return route.fulfill({ json: { ...demo, source: "live" } });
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
    if (path.endsWith("/profile"))
      return route.fulfill({
        json: {
          wallet,
          name: "SharpFlow",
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
            feesPaid: -4000,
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
          equityCurve: [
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
        },
      });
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

  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  await expect(page.getByText("Slippage simulator")).toBeVisible();
  await expect(page.getByText("Avg fill (VWAP)")).toBeVisible();
  await page.getByRole("button", { name: "Holders", exact: true }).click();
  await expect(page.getByText("$450K")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.locator("nav").getByRole("button", { name: "Flow" }).click();
  await expect(page.getByText("SharpFlow")).toBeVisible();

  await page.locator("nav").getByRole("button", { name: "Traders" }).click();
  await expect(page.getByText("SharpFlow", { exact: true })).toBeVisible();
  await page.getByText("SharpFlow", { exact: true }).click();
  const walletDialog = page.getByRole("dialog", { name: "Wallet positions" });
  await expect(walletDialog).toBeVisible();
  await expect(walletDialog.getByText("House money")).toBeVisible();
  await expect(
    walletDialog.getByText("PnL attribution (all-time)"),
  ).toBeVisible();
  await walletDialog
    .getByRole("button", { name: "Fees & Rewards", exact: true })
    .click();
  await expect(walletDialog.getByText("All-time fees burned")).toBeVisible();
  await expect(walletDialog.getByText("Diamond (T5)")).toBeVisible();
  await expect(walletDialog.getByText("$0.00 diff vs all-time")).toBeVisible();
  await walletDialog.getByRole("button", { name: /On-chain payouts/ }).click();
  await expect(walletDialog.getByText("0xrew998…")).toBeVisible();
  await walletDialog.getByRole("button", { name: /Deposits/ }).click();
  await expect(walletDialog.getByText("Playing on house money")).toBeVisible();
  await expect(walletDialog.getByText("0xabc123…")).toBeVisible();
  await walletDialog.getByRole("button", { name: /Open/ }).click();
  await expect(walletDialog.getByText("$2.2K").first()).toBeVisible();
});
