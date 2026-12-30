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

test("unknown all-time PnL and fees stay unknown while the rest still loads", async ({
  page,
}) => {
  const point = (day: number, economicPnl: number | null) => ({
    timestamp: Date.UTC(2026, 9, day) / 1000,
    economicPnl,
    realizedPnl: 5,
    unrealizedPnl: null,
    feesPaid: day === 3 ? null : -day,
    walletIncome: 1,
    volumeUsdc: 1000,
    tradeCount: 3,
  });
  const dialog = await openWallet(page, {
    attribution: {
      economicPnl: null,
      feesPaid: null,
      realizedPnl: 5,
      volumeUsdc: 1000,
      tradeCount: 3,
    },
    equityCurve: [point(1, 10), point(2, 20), point(3, null), point(4, 40)],
  });
  await expect(dialog.getByText("Vol $1K · 3 trades")).toBeVisible();
  const stat = (name: string) =>
    dialog.locator(".wallet-stats > div").filter({ hasText: name });
  await expect(stat("PnL").first().locator("dd").first()).toHaveText("—");
  // One unknown day breaks the line instead of drawing a drop to zero.
  const line = dialog.locator(".equity-svg path[stroke]").first();
  expect((await line.getAttribute("d"))!.match(/M/g)).toHaveLength(2);
  const coverage = dialog.locator(".coverage");
  await coverage.locator("summary").click();
  for (const gap of [
    "all-time PnL",
    "all-time fees",
    "some daily PnL",
    "some daily fees",
  ])
    await expect(coverage).toContainText(gap);
  await dialog.getByRole("button", { name: "Fees & Rewards" }).click();
  const row = dialog
    .locator(".attrib-list > div")
    .filter({ hasText: "Net fees burned" });
  await expect(row.locator("dd")).toHaveText("—");
  await expect(
    dialog.getByText("The feed left out fees for some days"),
  ).toBeVisible();
});

test("unreadable closed records count as missing history", async ({ page }) => {
  const dialog = await openWallet(page, {
    closedTruncated: true,
    closedSkipped: 2,
    closedSince: null,
    closedPositions: [
      closed(10, 300, {
        title: "Market 0xabab…abab",
        conditionId: "",
        tokenId: "1",
      }),
      closed(-4, 200, {
        title: "Market 0xabab…abab",
        conditionId: "",
        tokenId: "2",
      }),
    ],
  });
  const coverage = dialog.locator(".coverage");
  await expect(coverage.locator("summary")).toContainText(
    "2 positions decided · Partial history",
  );
  await coverage.locator("summary").click();
  await expect(coverage).toContainText("2 unreadable closed positions");
  await expect(dialog.getByText("Partial win rate")).toBeVisible();
  await expect(dialog.getByText("1W–1L")).toBeVisible();
  await dialog.getByRole("button", { name: /^Closed/ }).click();
  await expect(dialog.locator("tbody tr")).toHaveCount(2);
});

test("the fallback summary never counts an unknown result as zero", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.route("**/api/markets/wallet/*/profile", (route) =>
    route.fulfill({ status: 502 }),
  );
  let pnls: (number | null)[] = [null, null];
  await page.route(/\/api\/markets\/wallet\/0x[0-9a-f]+$/, (route) =>
    route.fulfill({
      json: pnls.map((pnl, i) =>
        closed(pnl, 0, { conditionId: "c" + i, title: "Open " + i, value: 50 }),
      ),
    }),
  );
  const open = async () => {
    await page.goto("/?tab=traders&wallet=0x" + "3".repeat(40));
    const pnl = page
      .locator(".wallet-stats > div")
      .filter({ hasText: "Unrealized PnL" });
    await expect(pnl).toBeVisible();
    return pnl;
  };
  const unknown = await open();
  await expect(unknown.locator("dd").first()).toHaveText("—");
  await expect(unknown).toContainText("From 0 of 2 positions");
  pnls = [12, null];
  const partial = await open();
  await expect(partial.locator("dd").first()).toHaveText("+$12");
  await expect(partial).toContainText("From 1 of 2 positions");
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

test("a stored result without PnL keeps the history partial", async ({
  page,
}) => {
  const dialog = await openWallet(page, {
    closedTruncated: false,
    closedSkipped: 0,
    closedPositions: [closed(10, 300), closed(-4, 200), closed(null, 100)],
  });
  const coverage = dialog.locator(".coverage");
  await expect(coverage.locator("summary")).toContainText(
    "2 positions decided · Partial history",
  );
  await coverage.locator("summary").click();
  await expect(coverage).toContainText("No PnL reported1 position");
  await expect(coverage).toContainText("Missing" + "PnL of 1 closed position");
  await expect(coverage).not.toContainText("unreadable");
  await expect(coverage).not.toContainText("Nothing");
  await expect(dialog.getByText("Partial win rate")).toBeVisible();
});

test("a position without a side, shares or entry shows no invented values", async ({
  page,
}) => {
  const bare = { outcome: null, size: null, avgPrice: null };
  const dialog = await openWallet(page, {
    openPositions: [
      closed(null, 0, {
        ...bare,
        title: "Bare open",
        size: 3,
        value: 2,
        currentPrice: null,
      }),
    ],
    closedPositions: [
      closed(5, 300, { avgPrice: 0.4 }),
      closed(5, 200, { ...bare, title: "Bare closed" }),
    ],
  });
  const stat = dialog
    .locator(".dna-grid > div")
    .filter({ hasText: "Avg entry odds" });
  await expect(stat.locator("dd")).toHaveText("40%");
  await dialog.getByRole("button", { name: /^Open/ }).click();
  const cell = (title: string, name: string) =>
    dialog.locator("tr").filter({ hasText: title }).locator(name);
  await expect(cell("Bare open", ".pos-side")).toHaveText("—");
  await expect(cell("Bare open", ".pos-entry")).toHaveText("—");
  await expect(cell("Bare open", ".pos-now")).toHaveText("—");
  await dialog.getByRole("button", { name: /^Closed/ }).click();
  for (const name of [".pos-side", ".pos-shares", ".pos-entry"])
    await expect(cell("Bare closed", name)).toHaveText("—");
  await expect(cell("Settled", ".pos-side")).toHaveText("Yes");
});
