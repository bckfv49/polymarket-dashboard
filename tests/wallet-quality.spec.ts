import { expect, test, type Page } from "@playwright/test";
import { mockLiveFeeds } from "./feeds";

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
});

const closed = (pnl: number | null, lastEventAt: number, extra = {}) => ({
  title: "Settled",
  outcome: "Yes",
  eventSlug: "",
  conditionId: "c" + lastEventAt,
  icon: "",
  size: 10,
  avgPrice: 0.5,
  currentPrice: 0,
  cost: 5,
  value: 0,
  pnl,
  pnlPct: null,
  realizedPnl: null,
  endDate: "",
  lastEventAt,
  ...extra,
});

async function openWallet(page: Page, profile: object) {
  await mockLiveFeeds(page, 0, profile);
  await page.goto("/");
  await page.locator("nav").getByRole("button", { name: "Traders" }).click();
  await page.getByText("SharpFlow", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Wallet positions" });
  await expect(dialog.locator(".coverage")).toBeVisible();
  return dialog;
}

test("the coverage row explains the sample behind the win rate and edge score", async ({
  page,
}) => {
  const start = Date.UTC(2026, 9, 1) / 1000;
  const dialog = await openWallet(page, {
    closedTruncated: true,
    closedSince: start,
    closedPositions: [
      ...Array.from({ length: 12 }, (_, i) =>
        closed(i % 3 ? 10 : -10, start + 86400 * (12 - i)),
      ),
      closed(0, start + 60),
      closed(50, start),
    ],
  });
  await expect(dialog.getByText(/^Edge \d+\/100$/)).toBeVisible();
  const coverage = dialog.locator(".coverage");
  await expect(coverage.locator("summary")).toContainText(
    "12 positions decided · Partial history",
  );
  await expect(coverage.locator("dl")).toBeHidden();
  await coverage.locator("summary").click();
  await expect(coverage.locator("dl")).toContainText(
    "Oct 1, 2026 – Oct 13, 2026",
  );
  await expect(coverage.locator("dl")).toContainText(
    "Closed at exactly $01 position",
  );
  await expect(coverage.locator("dl")).toContainText(
    "Left out at the edge of the loaded period1 position",
  );
  await expect(coverage.locator(".edge-parts")).toContainText("Win rate");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2);
});

test("an unknown period hides the win rate, and a short record has no edge score", async ({
  page,
}) => {
  const dialog = await openWallet(page, {
    closedTruncated: true,
    closedEdgeUnknown: true,
  });
  await expect(dialog.getByText("Unknown period")).toBeVisible();
  await expect(dialog.locator(".edge-pill")).toHaveCount(0);
  await dialog.locator(".coverage summary").click();
  await expect(dialog.getByText("needs 10 decided positions")).toBeVisible();
});

test("closed rows show their status, metric and missing values", async ({
  page,
}) => {
  const dialog = await openWallet(page, {
    closedPositions: [
      closed(-5, 300, {
        title: "Lost",
        status: "REDEEMABLE",
        pnlBasis: "total",
        pnlPct: -100,
      }),
      closed(4, 200, {
        title: "Partly known",
        status: "CLOSED",
        pnlBasis: "realized",
      }),
      closed(null, 100, { title: "No result", status: "CLOSED" }),
    ],
  });
  await dialog.getByRole("button", { name: /^Closed/ }).click();
  await expect(
    dialog.getByRole("columnheader", { name: "Total PnL" }),
  ).toBeVisible();
  const rows = dialog.locator("tbody tr");
  await expect(rows.nth(0)).toContainText("Redeemable");
  await expect(rows.nth(0)).toContainText("−$5 (-100.0%)");
  await expect(rows.nth(1)).toContainText("+$4");
  await expect(rows.nth(1)).toContainText("Realized only");
  await expect(rows.nth(2).locator("td").last()).toHaveText("—");
});

test("missing metrics read as unknown instead of zero", async ({ page }) => {
  const dialog = await openWallet(page, {
    biggestWin: null,
    views: null,
    attribution: {
      economicPnl: 100,
      feesPaid: -10,
      realizedPnl: null,
      unrealizedPnl: null,
      tradePnl: null,
      makerRebate: 0,
      takerRebate: null,
      rewardIncome: null,
      yieldIncome: null,
      referralIncome: null,
      walletIncome: null,
      volumeUsdc: null,
      tradeCount: null,
    },
  });
  await expect(dialog.getByText("Vol — · — trades")).toBeVisible();
  const row = (name: string) =>
    dialog.locator(".attrib-list > div").filter({ hasText: name });
  await expect(row("Maker rebates").locator("dd")).toHaveText("$0.00");
  await expect(row("Taker rebates").locator("dd")).toHaveText("—");
  await dialog.getByRole("button", { name: "Fees & Rewards" }).click();
  await expect(row("Net fee & incentive").locator("dd")).toHaveText("—");
  await expect(row("Net fees burned").locator("dd")).toHaveText("−$10.00");
});

test("skipped transfers explain the missing running net", async ({ page }) => {
  const dialog = await openWallet(page, {
    cashflowSummary: {
      totalDeposited: 50000,
      totalWithdrawn: 75000,
      netDeposited: -25000,
      depositCount: 1,
      withdrawalCount: 1,
      firstDepositAt: 1,
      lastDepositAt: 1,
      largestDeposit: 30000,
      largestWithdrawal: 75000,
      avgDeposit: 25000,
      houseMoney: false,
      truncated: true,
      skipped: 2,
    },
  });
  await dialog.getByRole("button", { name: /^Deposits/ }).click();
  await expect(
    dialog.getByText("2 transfers have an unreadable amount or date"),
  ).toBeVisible();
  await expect(
    dialog.locator("tbody tr").first().locator("td").nth(3),
  ).toHaveText("—");
});
