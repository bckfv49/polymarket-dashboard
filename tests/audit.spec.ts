import { expect, test, type Page } from "@playwright/test";
import { mockLiveFeeds } from "./feeds";
import { settle } from "./settle";

declare const axe: typeof import("axe-core");

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockLiveFeeds(page, 120);
});

function tab(page: Page, name: string) {
  return page.locator("nav").getByRole("button", { name });
}

test("Flow distinguishes no trades from a failed feed and searches by wallet", async ({
  page,
}) => {
  await page.goto("/?tab=flow");
  const field = page.getByLabel("Filter whale tape");
  const summary = page.getByLabel("Whale tape summary");
  await expect(summary).toContainText("100% buy");
  await field.fill("0x33333333");
  await expect(page.getByText("SharpFlow")).toBeVisible();
  await field.fill("nobody");
  await expect(page.getByText("No matching trades")).toBeVisible();
  await expect(summary).not.toContainText("% buy");
  await page.getByRole("button", { name: "Clear filter" }).click();
  await page.getByRole("button", { name: "Sells", exact: true }).click();
  await expect(page.getByText("No matching trades")).toBeVisible();
  await page.getByRole("button", { name: "Buys", exact: true }).click();
  await expect(summary).toContainText("100% buy");
  await page.route("**/api/markets/flow**", (r) => r.fulfill({ status: 502 }));
  await page.getByText("$2.5K+", { exact: true }).click();
  await expect(page.getByText("Unable to load trade flow")).toBeVisible();
  await expect(summary).not.toContainText("$0");
  await expect(summary).not.toContainText("% buy");
  await page.unroute("**/api/markets/flow**");
  await page.getByText("Try again").click();
  await expect(page.getByText("SharpFlow")).toBeVisible();
});

test("leaderboard distinguishes empty sectors, unavailable data and real results", async ({
  page,
}) => {
  await page.route("**/api/markets/leaderboard**", (r) =>
    r.fulfill({ json: [] }),
  );
  await page.goto("/?tab=traders");
  await expect(
    page.getByText("No ranked traders in this window"),
  ).toBeVisible();
  const summary = page.getByLabel("Leaderboard summary");
  await expect(summary).not.toContainText("$0");
  await page.route("**/api/markets/leaderboard**", (r) =>
    r.fulfill({ status: 502 }),
  );
  await page.getByText("Weather", { exact: true }).click();
  await expect(page.getByText("Unable to load leaderboard")).toBeVisible();
  await expect(summary).not.toContainText("$0");
  await page.unroute("**/api/markets/leaderboard**");
  await page.getByText("Try again").click();
  await expect(summary).toContainText("$95K");
  await page.getByRole("button", { name: "Biggest wins" }).click();
  await expect(page.getByText("Biggest Test Event")).toBeVisible();
  await expect(page.getByLabel("Biggest wins summary")).toContainText("$80K");
});

test("narrow screens keep the map, trade rows and calculator in bounds", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto("/?tab=landscape");
  await expect(
    page.getByRole("button", { name: "Reset camera" }),
  ).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".map-value")).toBeVisible();
  const map = page.locator(".map > svg");
  const before = await map.locator("circle").first().getAttribute("cx");
  await page.getByLabel("Zoom in").click();
  await expect(map.locator("circle").first()).not.toHaveAttribute(
    "cx",
    before!,
  );
  await page.getByLabel("Reset camera").click();
  await expect(map.locator("circle").first()).toHaveAttribute("cx", before!);
  await tab(page, "Flow").click();
  await expect(page.locator(".flow-market")).toBeVisible();
  expect(
    await page
      .locator(".flow-market .row-title")
      .evaluate((e) => e.clientWidth),
  ).toBeGreaterThan(170);
  await expect(page.locator(".trader-btn")).toBeInViewport({ ratio: 1 });
  await tab(page, "Markets").click();
  await page
    .getByRole("button", { name: "Market details", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Calculator", { exact: true }).click();
  await dialog
    .getByRole("slider", { name: /fair probability/ })
    .press("ArrowRight");
  await expect(dialog.getByText("Half Kelly (balanced)")).toBeVisible();
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2);
  const input = dialog.getByLabel("Bankroll (USD)");
  await input.fill("");
  await expect(input).toHaveValue("");
  await input.fill("1000");
  expect(
    await input.evaluate((el: HTMLInputElement) => el.validity.valid),
  ).toBe(true);
});

test("empty order book and holder feeds show no invented split", async ({
  page,
}) => {
  await page.route("**/api/markets/*/book", (r) =>
    r.fulfill({
      json: {
        bids: [],
        asks: [],
        timestamp: 1800000000,
        timestampMs: 1800000000000,
      },
    }),
  );
  await page.route("**/api/markets/*/holders", (r) =>
    r.fulfill({ json: { yes: [], no: [], openInterest: null } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("No orders in the book")).toBeVisible();
  await dialog.getByRole("button", { name: "Holders", exact: true }).click();
  await expect(dialog.getByText("No holder data available")).toBeVisible();
  await expect(dialog.locator(".imbalance")).toHaveCount(0);
});

test("submitting a name while results load opens the requested trader only once", async ({
  page,
}) => {
  let unblock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await page.route("**/api/markets/profiles/search**", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.goto("/?tab=traders");
  const field = page.getByLabel("Search trader by username or 0x wallet");
  await field.fill("sharp");
  await field.press("Enter");
  unblock();
  await expect(
    page.getByRole("dialog").getByText("Fees & Rewards"),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

async function scan(page: Page, view: string) {
  await settle(page);
  const violations = await page.evaluate(async () => {
    const report = await axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      },
    });
    return report.violations.map((v) => ({
      rule: v.id,
      nodes: v.nodes
        .slice(0, 4)
        .map((n) => ({ element: n.target, reason: n.failureSummary })),
    }));
  });
  expect.soft(violations, view).toEqual([]);
}

for (const theme of ["light", "dark"]) {
  test(`accessible controls, labels and contrast across tabs in ${theme} mode`, async ({
    page,
  }) => {
    test.setTimeout(180000);
    await page.addInitScript(
      (theme) => localStorage.setItem("theme", theme),
      theme,
    );
    await page.goto("/");
    await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
    await page.locator(".row-title").first().waitFor();
    await page.locator(".market-panel .star").click();
    await scan(page, "Markets");
    for (const [name, selector] of [
      ["Flow", ".trader-btn"],
      ["Landscape", ".map-value"],
      ["Watchlist", ".markets .row-title"],
      ["Traders", ".trader-name"],
    ]) {
      await tab(page, name).click();
      await page.locator(selector).first().waitFor();
      await scan(page, name);
    }
    await page.locator(".trader-name").first().click();
    await page.getByText("Fees & Rewards").click();
    await page.locator(".fee-svg").waitFor();
    await scan(page, "Fees & Rewards");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog", { name: "Command palette" }).waitFor();
    await scan(page, "Command palette");
  });
}

async function exerciseChoices(page: Page, label: string) {
  const group = page.getByRole("group", { name: label, exact: true });
  await expect(group).toBeVisible();
  const options = group.getByRole("button");
  const count = await options.count();
  expect(count).toBeGreaterThan(1);
  for (let i = 1; i <= count; i++) {
    const button = options.nth(i % count);
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(group.locator("[aria-pressed=true]")).toHaveCount(1);
  }
}

test("all screener switches, sorting, paging and theme persistence", async ({
  page,
}) => {
  test.setTimeout(80000);
  await page.goto("/");
  await page.locator(".row-title").first().waitFor();
  await page.getByRole("button", { name: "Use dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Use light theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  for (const label of [
    "History period",
    "Movers period",
    "Signal rail mode",
    "Market category",
    "Quick screener views",
  ])
    await exerciseChoices(page, label);
  await page.getByRole("button", { name: "bckfv Terminal" }).click();
  for (const column of await page
    .locator(".markets thead th:has(button)")
    .all()) {
    if (!(await column.isVisible())) continue;
    await column.getByRole("button").click();
    const order = await column.getAttribute("aria-sort");
    expect(order).toMatch(/^(ascending|descending)$/);
    await column.getByRole("button").click();
    await expect(column).toHaveAttribute(
      "aria-sort",
      order === "ascending" ? "descending" : "ascending",
    );
  }
  await page.locator(".pager select").selectOption("10");
  await expect(page.locator(".markets tbody tr")).toHaveCount(10);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.locator(".pager")).toContainText("11–20");
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(page.locator(".pager")).toContainText("1–10");
});

test("Flow and Traders controls request the selected filters and open the correct profile", async ({
  page,
}) => {
  test.setTimeout(70000);
  await page.goto("/?tab=flow");
  await exerciseChoices(page, "Minimum trade size");
  await exerciseChoices(page, "Trade side");
  await page.getByRole("button", { name: "Refresh flow" }).click();
  await tab(page, "Traders").click();
  await exerciseChoices(page, "Leaderboard sort");
  await exerciseChoices(page, "Leaderboard window");
  await exerciseChoices(page, "Trader category");
  const weather = page.waitForRequest(
    (r) =>
      r.url().includes("/leaderboard?") &&
      r.url().includes("category=WEATHER") &&
      r.url().includes("sort_by=VOLUME"),
  );
  await page.getByText("By Vol", { exact: true }).click();
  await page.getByText("Weather", { exact: true }).click();
  await weather;
  await page.getByText("Biggest wins", { exact: true }).click();
  await page.getByRole("button", { name: "Inspect SharpFlow" }).click();
  const dialog = page.getByRole("dialog");
  await exerciseChoices(page, "Chart series");
  const pnl = dialog.getByRole("slider", { name: "Economic PnL history" });
  await pnl.press("Home");
  await expect(pnl).toHaveAttribute("aria-valuenow", "0");
  await pnl.press("End");
  await expect(pnl).toHaveAttribute("aria-valuenow", "119");
  await dialog.getByText("Fees & Rewards").click();
  await exerciseChoices(page, "Fee chart mode");
  await exerciseChoices(page, "Fee chart window");
  await dialog.getByRole("button", { name: /On-chain payouts/ }).click();
  await exerciseChoices(page, "Payout program filter");
  await dialog
    .locator(".dossier-tabs")
    .getByText(/Deposits/)
    .click();
  await exerciseChoices(page, "Cashflow filter");
  await dialog
    .locator(".dossier-tabs")
    .getByText(/Closed/)
    .click();
  await expect(dialog.getByText("Closed Test Market")).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("market detail tabs, nested holder profile, trade size and exports", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.route("**/api/markets/*/history**", (r) =>
    r.fulfill({
      json: [
        [1800000000, 0.6],
        [1800003600, 0.4],
      ],
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  const detail = page.getByRole("dialog", { name: "Market details" });
  const size = detail.getByLabel("Simulated order size in USD");
  await expect(size).toHaveValue("2500");
  await size.clear();
  await expect(size).toHaveValue("");
  await expect(detail.locator(".sim-readout")).toHaveCount(0);
  for (const preset of await detail.locator(".sim-presets button").all()) {
    await preset.click();
    await expect(preset).toHaveAttribute("aria-pressed", "true");
    expect(
      await size.evaluate((input: HTMLInputElement) => input.validity.valid),
    ).toBe(true);
  }
  await exerciseChoices(page, "Simulated side");
  await detail.getByRole("button", { name: "Trades", exact: true }).click();
  await expect(detail.getByText("No recent trades")).toBeVisible();
  await detail.getByRole("button", { name: "Holders", exact: true }).click();
  await detail.getByText("SharpFlow").click();
  await expect(
    page.getByRole("dialog", { name: "Wallet positions" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Prices", exact: true }).click();
  const download = page.waitForEvent("download");
  await detail.getByText("Export 2 points").click();
  expect((await download).suggestedFilename()).toMatch(/^history-\d+\.csv$/);
  await detail.getByRole("button", { name: "Rules", exact: true }).click();
  await expect(detail.locator(".rules")).toBeVisible();
  const related = detail.getByRole("button", { name: "Related", exact: true });
  if (await related.count()) {
    const current = page.url();
    await related.click();
    await detail.locator(".picker-list button").first().click();
    await expect(page).not.toHaveURL(current);
  }
});

test("switching tabs or cancelling a pending trader search never opens a stale result", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/markets/profiles/search**", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.goto("/?tab=traders");
  const field = page.getByLabel("Search trader by username or 0x wallet");
  const completed = page.waitForResponse((r) =>
    r.url().includes("/profiles/search?"),
  );
  await field.fill("sharp");
  await field.press("Enter");
  await field.press("Escape");
  release();
  await completed;
  await field.click();
  await expect(page.getByRole("option", { name: /SharpFlow/ })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the fee chart and daily table both show the sign of a net refund", async ({
  page,
}) => {
  const start = Date.UTC(2026, 0, 2) / 1000;
  await mockLiveFeeds(page, 0, {
    equityCurve: [-10, -8.25].map((feesPaid, i) => ({
      timestamp: start + i * 86400,
      economicPnl: feesPaid,
      realizedPnl: feesPaid,
      unrealizedPnl: 0,
      volumeUsdc: 1000,
      feesPaid,
      feesGross: -10,
      feesRefunded: i * 1.75,
      tradeCount: 1,
      walletIncome: 0,
    })),
  });
  await page.goto("/?tab=traders");
  await page.getByRole("button", { name: "Inspect SharpFlow" }).click();
  await page.getByText("Fees & Rewards").click();
  const fees = page.getByRole("slider", { name: "Daily fees and rewards" });
  await fees.press("End");
  await expect(fees).toHaveAttribute("aria-valuetext", /\+\$1\.75 net refund/);
  await expect(
    page.locator(".fee-ledger-table tbody tr").first(),
  ).toContainText("+$1.75");
  await fees.press("Home");
  await expect(page.locator(".fee-readout")).toContainText("−$10.00");
});

test("mobile tabs stay reachable and the copy controls use the exact market and wallet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          document.body.dataset.copied = value;
        },
      },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  const market = page.getByRole("dialog", { name: "Market details" });
  await market.getByRole("button", { name: "Copy market URL" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", page.url());
  expect(
    await market
      .locator(".tabs")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2);
  await page.keyboard.press("Escape");
  await tab(page, "Traders").click();
  await page.getByRole("button", { name: "Inspect SharpFlow" }).click();
  const wallet = page.getByRole("dialog", { name: "Wallet positions" });
  await wallet.getByTitle("Copy full address").click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-copied",
    "0x" + "3".repeat(40),
  );
  expect(
    await wallet
      .locator(".tabs")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2);
  await wallet
    .locator(".dossier-tabs")
    .getByText(/Closed/)
    .click();
  await expect(wallet.getByText("Closed Test Market")).toBeVisible();
});
