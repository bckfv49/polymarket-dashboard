import { mockLiveFeeds } from "./feeds";
import { expect, test, type Locator, type Page } from "@playwright/test";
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
  await page.locator("nav").getByText("Watchlist").click();
  await page.evaluate(() => {
    localStorage.setItem(
      "bckfv.filters",
      JSON.stringify({ min: 0, max: 100, volume: 1e15, liquidity: 0, days: 0 }),
    );
  });
  await page.reload();
  await expect(page.locator("nav [aria-current=page]")).toContainText(
    "Watchlist",
  );
  await expect(page.locator(".row-title")).toHaveCount(1);
  await page.locator(".row-title").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.reload();
  await expect(dialog.getByText("Timestamp (UTC)")).toBeVisible();
  await dialog.getByRole("button", { name: "24H", exact: true }).click();
  await expect(dialog.locator("tbody tr").first()).toBeVisible();
  expect(await dialog.locator("tbody tr").count()).toBeLessThanOrEqual(26);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("nav [aria-current=page]")).toContainText(
    "Watchlist",
  );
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
  await page.addInitScript(() => {
    localStorage.setItem(
      "watchlist",
      JSON.stringify(Array.from({ length: 123 }, (_, i) => String(i))),
    );
    localStorage.setItem("bckfv.odds", "dec");
  });
  await page.goto("/?sample=1");
  await page.locator(".row-title").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390, 600, 768, 941, 980, 1024, 1081, 1141, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator(".categories")).toBeVisible();
    expect(
      await page
        .locator("nav")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
      `Navigation clipped at ${width}px`,
    ).toBeLessThan(2);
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
  demo.timestamp++;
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
  await detail
    .getByRole("slider", { name: /fair probability/ })
    .press("ArrowRight");
  await expect(detail.getByText("Half Kelly (balanced)")).toBeVisible();
});

test("flow tape, traders leaderboard, wallet inspector and depth simulator render live feeds", async ({
  page,
}) => {
  await mockLiveFeeds(page);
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
  await expect(
    walletDialog.locator(".dna-tag", { hasText: "Deposits recovered" }),
  ).toBeVisible();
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
  await expect(
    walletDialog.locator("dd", { hasText: "Deposits recovered" }),
  ).toBeVisible();
  await expect(walletDialog.getByText("0xabc123…")).toBeVisible();
  await walletDialog.getByRole("button", { name: /Open/ }).click();
  await expect(walletDialog.getByText("$2.2K").first()).toBeVisible();
});

async function openDossier(page: Page, days = 120, profile = {}) {
  await mockLiveFeeds(page, days, profile);
  await page.goto("/");
  await page.locator("nav").getByRole("button", { name: "Traders" }).click();
  await page.getByText("SharpFlow", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Wallet positions" });
  await expect(dialog.getByText("Fees & Rewards")).toBeVisible();
  return dialog;
}

test("fee readout follows the actual bar across chart windows and widths", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 980 });
  const dialog = await openDossier(page);
  await dialog.getByText("Fees & Rewards").click();
  const chart = dialog.locator(".fee-svg");
  const controls = dialog.getByRole("group", { name: "Fee chart window" });
  const head = dialog.locator(".fee-chart-head");
  for (const [label, count] of [
    ["30D", 30],
    ["14D", 14],
    ["90D", 90],
    ["All", 120],
  ] as const) {
    await controls.getByText(label, { exact: true }).click();
    const bars = chart.locator("rect");
    await expect(bars).toHaveCount(count);
    await bars.last().hover();
    await expect(bars.last()).toHaveCSS("cursor", /url\(.+\).*default$/);
    await expect(chart.locator('line[stroke-dasharray="2 3"]')).toHaveCount(0);
    await expect(head).toContainText("Apr 30, 2026");
    await expect(head).toContainText("−$120.00");
    await bars.first().hover();
    await expect(head).toContainText("−$" + (121 - count) + ".00");
  }
  await controls.getByText("30D").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await chart.locator("rect").nth(28).hover();
  await expect(head).toContainText("Apr 29, 2026");
  await dialog.getByText("vs Incentives").click();
  // The hit area is the whole column, not only the bar drawn in it.
  const area = (await chart.boundingBox())!;
  const bar = (await chart
    .locator("g")
    .nth(28)
    .locator("rect")
    .last()
    .boundingBox())!;
  await chart.hover({
    position: { x: bar.x + bar.width / 2 - area.x, y: area.height / 2 },
  });
  await expect(head).toContainText("Apr 29, 2026");
  await expect(head).toContainText("−$119.00");
  await expect(head).toContainText("+$2.00");
  await expect(chart.locator("text").first()).toHaveCSS(
    "cursor",
    /url\(.+\).*default$/,
  );
  await dialog.getByText("Cumulative").click();
  await chart.hover();
  await expect(chart.locator("path").first()).toHaveCSS(
    "cursor",
    /url\(.+\).*default$/,
  );
});

test("fee chart controls do not select text and still support keyboard focus", async ({
  page,
}) => {
  const dialog = await openDossier(page);
  await dialog.getByText("Fees & Rewards").click();
  const windowControls = dialog.getByRole("group", {
    name: "Fee chart window",
  });
  const button = windowControls.getByText("14D");
  await button.dblclick();
  await expect(button).toHaveCSS("cursor", "pointer");
  await expect(button).toHaveCSS("user-select", "none");
  await expect(dialog.locator(".fee-svg text").first()).toHaveCSS(
    "user-select",
    "none",
  );
  await page.keyboard.press("Tab");
  await expect(windowControls.getByText("30D")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(windowControls.getByText("30D")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("PnL chart tracks the final point before the price labels", async ({
  page,
}) => {
  const dialog = await openDossier(page);
  await dialog.locator(".equity-svg circle").hover();
  await expect(dialog.locator(".dossier-chart-head")).toContainText(
    "May 1, 2026",
  );
});

test.describe("touchscreen dossier", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 844 } });
  test("a tap keeps the chosen fee day and keyboard navigation reaches each end", async ({
    page,
  }) => {
    const dialog = await openDossier(page);
    const fees = dialog.getByText("Fees & Rewards");
    await fees.tap();
    await expect(fees).toHaveCSS("caret-color", "rgba(0, 0, 0, 0)");
    await expect(fees).toHaveCSS("outline-style", "none");
    const chart = dialog.locator(".fee-svg");
    const head = dialog.locator(".fee-chart-head");
    await chart.locator("rect").nth(9).tap();
    await expect(head).toContainText("Apr 10, 2026");
    await chart.press("ArrowRight");
    await expect(head).toContainText("Apr 11, 2026");
    await chart.press("Home");
    await expect(head).toContainText("Apr 1, 2026");
    await chart.press("End");
    await expect(head).toContainText("Apr 30, 2026");
    await dialog.getByText("Cumulative").click();
    await expect(chart.locator("circle")).toHaveCount(2);
    await dialog.getByRole("button", { name: /On-chain payouts/ }).click();
    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBe(0);
  });
});

test("a one-day chart shows cumulative points and the audit reports cents", async ({
  page,
}) => {
  const dialog = await openDossier(page, 1);
  await dialog.getByText("Fees & Rewards").click();
  await dialog.getByText("Cumulative").click();
  await expect(dialog.locator(".fee-svg circle")).toHaveCount(2);
  await expect(dialog.getByText("$0.03 diff vs all-time")).toBeVisible();
});

test("payout and deposit exports honor their active filters", async ({
  page,
}) => {
  const dialog = await openDossier(page);
  async function exportRows() {
    const download = page.waitForEvent("download");
    await dialog.getByText("Export CSV").click();
    return readFileSync(await (await download).path(), "utf8").split("\r\n");
  }
  await dialog.getByText("Fees & Rewards").click();
  await dialog.getByText(/On-chain payouts/).click();
  await dialog.getByText("Maker (1)").click();
  const payouts = await exportRows();
  expect(payouts).toHaveLength(2);
  expect(payouts[1]).toContain("MAKER_REBATE");
  await dialog
    .locator(".dossier-tabs")
    .getByText(/Deposits/)
    .click();
  await dialog.getByText(/Withdrawals \(/).click();
  const deposits = await exportRows();
  expect(deposits).toHaveLength(2);
  expect(deposits[1]).toContain("WITHDRAWAL");
});

test("failed data feeds never masquerade as zero balances or verified fee history", async ({
  page,
}) => {
  const dialog = await openDossier(page, 0, {
    partial: true,
    historyUnavailable: true,
    equityCurve: [],
    balances: null,
    openTruncated: true,
    openValue: 8500,
    closedTruncated: true,
    payoutsUnavailable: true,
    payouts: [],
  });
  await expect(dialog.getByText("Open value")).toBeVisible();
  await expect(dialog.getByText("$8.5K", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Recent win rate")).toBeVisible();
  await dialog.getByText("Fees & Rewards").click();
  await expect(dialog.getByText("Daily history unavailable")).toBeVisible();
  await expect(dialog.getByText(/diff vs all-time/)).toHaveCount(0);
  await dialog.getByRole("button", { name: /On-chain payouts/ }).click();
  await expect(dialog.getByText("Payout history unavailable")).toBeVisible();
});

test("book deltas update quotes and depth together, including removals and disconnect", async ({
  page,
}) => {
  await mockLiveFeeds(page, 0, {}, true);
  let stream: import("@playwright/test").WebSocketRoute | undefined;
  await page.routeWebSocket(/\/ws\/market/, (socket) => {
    socket.onMessage((message) => {
      if (message === "PING") return socket.send("PONG");
      stream = socket;
      socket.send(
        JSON.stringify({
          event_type: "book",
          bids: [{ price: "0.51", size: "500" }],
          asks: [{ price: "0.62", size: "400" }],
        }),
      );
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  const depth = page.locator("dialog .depth");
  await expect(depth.getByText("51¢")).toBeVisible();
  await expect(page.locator(".depth-chart path[stroke]").first()).toBeVisible();
  stream!.send(
    JSON.stringify({
      event_type: "price_change",
      price_changes: [
        {
          side: "BUY",
          price: "0.53",
          size: "750",
          best_bid: "0.53",
          best_ask: "0.62",
        },
        {
          side: "SELL",
          price: "0.62",
          size: "0",
          best_bid: "0.53",
          best_ask: "1",
        },
      ],
    }),
  );
  await expect(depth.getByText("53¢")).toBeVisible();
  await expect(depth.getByText("62¢")).toHaveCount(0);
  await expect(depth.getByText("55¢")).toHaveCount(0);
  await expect(
    page.getByText("One or both sides empty", { exact: false }),
  ).toBeVisible();
  await stream!.close();
  await expect(depth.getByText("55¢")).toBeVisible();
});

test("every loaded payout, daily fee and cashflow can be reached", async ({
  page,
}) => {
  const events = Array.from({ length: 280 }, (_, i) => ({
    timestamp: 1798416000 - i * 3600,
    amount: 100,
    txHash: i === 279 ? "0xlast0000" : "0x" + i,
  }));
  const dialog = await openDossier(page, 366, {
    payouts: events.map((e) => ({ ...e, type: "REWARD" })),
    cashflows: events.map((e) => ({ ...e, type: "DEPOSIT" })),
  });
  await dialog.getByText("Fees & Rewards").click();
  const next = dialog.getByRole("button", { name: /Show more/ });
  await expect(next).toBeVisible();
  await next.click();
  await expect(dialog.locator(".fee-ledger-table tbody tr")).toHaveCount(366);
  await dialog.getByText(/On-chain payouts/).click();
  await next.click();
  await expect(dialog.getByText("0xlast00…")).toBeVisible();
  await dialog
    .locator(".dossier-tabs")
    .getByText(/Deposits/)
    .click();
  await next.click();
  await expect(dialog.getByText("0xlast00…")).toBeVisible();
});

/** WCAG contrast between the left edge of an element and its background nearby. */
async function edgeContrast(page: Page, target: Locator) {
  const shot = (await target.screenshot()).toString("base64");
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes]));
    const context = new OffscreenCanvas(image.width, image.height).getContext(
      "2d",
    )!;
    context.drawImage(image, 0, 0);
    const [edge, row] = [1, 6].map((x) => {
      const pixel = context.getImageData(x, image.height >> 1, 1, 1).data;
      const [r, g, b] = Array.from(pixel, (v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    });
    return (Math.max(edge, row) + 0.05) / (Math.min(edge, row) + 0.05);
  }, shot);
}

test("tab clicks leave no caret or focus ring and Tab restores keyboard focus", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.goto("/");
  const nav = page.locator("nav");
  const traders = nav.getByRole("button", { name: "Traders" });
  await traders.click();
  await expect(traders).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Shift");
  await expect(traders).toHaveCSS("outline-style", "none");
  await expect(traders).toHaveCSS("user-select", "none");
  await expect(traders).toHaveCSS("caret-color", "rgba(0, 0, 0, 0)");
  await page.keyboard.press("Tab");
  const landscape = nav.getByRole("button", { name: "Landscape" });
  await expect(landscape).toBeFocused();
  await expect(landscape).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Shift+Tab");
  await expect(traders).toBeFocused();
  await traders.click();
  await expect(traders).toHaveCSS("outline-style", "none");
  const field = page.getByLabel("Search trader by username or 0x wallet");
  await field.fill("sharp");
  const result = page.getByRole("option", { name: /SharpFlow/ });
  await expect(result).toBeVisible();
  await field.press("ArrowDown");
  await expect(field).toBeFocused();
  await expect(result).toHaveAttribute("aria-selected", "true");
  await expect(field).toHaveAttribute(
    "aria-activedescendant",
    (await result.getAttribute("id"))!,
  );
  for (const theme of ["light", "dark"]) {
    await page
      .locator("html")
      .evaluate((el, theme) => (el.dataset.theme = theme), theme);
    // Read from the rendered pixels: the bar at the left edge and the row beside it.
    const contrast = await edgeContrast(page, result);
    expect(contrast, theme).toBeGreaterThanOrEqual(3);
  }
  await expect(result.locator("strong")).toHaveCSS(
    "caret-color",
    "rgba(0, 0, 0, 0)",
  );
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await expect(field).not.toHaveCSS("caret-color", "rgba(0, 0, 0, 0)");
  await field.press("End");
  await field.press("x");
  await expect(field).toHaveValue("sharpx");
});

test("pressing a tab does not shrink it and button labels cannot be selected", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?sample=1");
  const markets = page.locator("nav").getByRole("button", { name: "Markets" });
  await markets.hover();
  await page.mouse.down();
  expect(await markets.evaluate((el) => getComputedStyle(el).transform)).toBe(
    "none",
  );
  await page.mouse.up();
  await page.locator(".row-title").first().waitFor();
  const controls = page.locator(
    "button, .segments, .tabs, nav, select, a.control",
  );
  expect(
    await controls.evaluateAll((elements) =>
      elements
        .filter(
          (el) =>
            getComputedStyle(el).userSelect !== "none" ||
            getComputedStyle(el).caretColor !== "rgba(0, 0, 0, 0)",
        )
        .map((el) => el.outerHTML.slice(0, 80)),
    ),
  ).toEqual([]);
});

test("only the focused market responds to the star shortcut", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  const rows = page.locator(".markets tbody tr");
  await rows.first().waitFor();
  await page.keyboard.press("j");
  await expect(rows.first().locator(".row-title")).toBeFocused();
  await page.locator(".odds-btn").click();
  await page.keyboard.press("s");
  await expect(rows.first().locator(".star")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await rows.nth(1).locator(".row-title").focus();
  await page.keyboard.press("s");
  await expect(rows.nth(1).locator(".star")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("k");
  await expect(rows.first().locator(".row-title")).toBeFocused();
});

test("keyboard navigation keeps highlighted commands visible and respects focused buttons", async ({
  page,
}) => {
  await page.setViewportSize({ width: 980, height: 600 });
  await page.goto("/?sample=1");
  await page.locator(".row-title").first().waitFor();
  await page.keyboard.press("Control+k");
  const input = page.getByLabel("Command palette search");
  for (let i = 0; i < 12; i++) await input.press("ArrowDown");
  await expect(
    page.getByRole("dialog").getByRole("option", { selected: true }),
  ).toBeInViewport();
  await page.keyboard.press("Escape");
  await page.keyboard.press("j");
  await expect(page.locator(".markets .row-title:focus")).toBeInViewport();
  await page
    .locator("nav")
    .getByRole("button", { name: "Landscape" })
    .press("Enter");
  await expect(page.locator(".map-value")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("trader search works on a phone and Escape dismisses results", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/");
  await page.locator("nav").getByRole("button", { name: "Traders" }).click();
  const field = page.getByLabel("Search trader by username or 0x wallet");
  const filters = page.getByLabel("Traders view");
  const boxes = await Promise.all([field.boundingBox(), filters.boundingBox()]);
  expect(boxes[0]!.y + boxes[0]!.height).toBeLessThanOrEqual(boxes[1]!.y);
  await field.fill("Sharp");
  const option = page.getByRole("option", { name: /SharpFlow/ });
  await expect(option).toBeVisible();
  await field.press("Escape");
  await expect(option).toHaveCount(0);
});

test("the price low label clears its marker even on the last grid line", async ({
  page,
}) => {
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  await page.route("**/api/markets/**/history**", (route) =>
    route.fulfill({
      json: [
        [demo.timestamp - 7200, 0.6],
        [demo.timestamp - 3600, 0.1],
        [demo.timestamp, 0.35],
      ],
    }),
  );
  await page.goto("/?sample=1");
  const extrema = page.locator(".chart .extrema");
  await expect(extrema).toBeVisible();
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(async () => {
        const marker = await extrema.locator("circle").last().boundingBox();
        const label = await extrema.locator("text").last().boundingBox();
        return label!.y - marker!.y - marker!.height;
      })
      .toBeGreaterThan(0);
  }
});

test("recent traders record opened dossiers, not typed queries, and survive reload", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.goto("/");
  const traders = page.locator("nav").getByRole("button", { name: "Traders" });
  const field = page.getByLabel("Search trader by username or 0x wallet");
  const history = page.getByRole("listbox", {
    name: "Recent trader searches",
  });
  const dialog = page.getByRole("dialog", { name: "Wallet positions" });
  await traders.click();
  await field.fill("just typing");
  const result = page.getByRole("option", { name: /SharpFlow/ });
  await expect(result).toBeVisible();
  await field.fill("");
  await expect(history).toHaveCount(0);
  await field.fill("sharp");
  await result.click();
  await expect(dialog.getByText("Fees & Rewards")).toBeVisible();
  await page.keyboard.press("Escape");
  await field.click();
  await expect(history.getByRole("option")).toHaveCount(1);
  await expect(history).toContainText("SharpFlow");
  await field.press("Escape");
  await expect(history).toHaveCount(0);
  await field.click();
  await history.getByRole("option").click();
  await expect(dialog.getByText("Fees & Rewards")).toBeVisible();
  await page.keyboard.press("Escape");
  for (const id of ["a", "b", "c", "d", "e", "B"]) {
    await field.fill("0x" + id.repeat(40));
    await field.press("Enter");
    await expect(dialog.getByText("Fees & Rewards")).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.reload();
  await expect(traders).toHaveAttribute("aria-current", "page");
  await field.click();
  await expect(history.getByRole("option")).toHaveCount(5);
  await expect(history.locator("strong")).toHaveText([
    "Desk b",
    "Desk e",
    "Desk d",
    "Desk c",
    "Desk a",
  ]);
  await page.getByRole("button", { name: "Clear recent traders" }).click();
  await page.reload();
  await expect(traders).toHaveAttribute("aria-current", "page");
  await field.click();
  await expect(history).toHaveCount(0);
});

test("recent traders exclude the top 50, biggest wins, Flow and failed profiles", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.route("**/api/markets/wallet/0x999*/profile", (route) =>
    route.fulfill({ status: 502 }),
  );
  await page.goto("/");
  await page.locator("nav").getByRole("button", { name: "Flow" }).click();
  await page.getByText("SharpFlow", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Wallet positions" });
  await expect(dialog.getByText("Fees & Rewards")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("nav").getByRole("button", { name: "Traders" }).click();
  const field = page.getByLabel("Search trader by username or 0x wallet");
  const inspect = page.getByRole("button", { name: "Inspect SharpFlow" });
  await inspect.click();
  await expect(dialog.getByText("Fees & Rewards")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Biggest wins" }).click();
  await expect(page.getByText("Biggest Test Event")).toBeVisible();
  await inspect.click();
  await expect(dialog.getByText("Fees & Rewards")).toBeVisible();
  await page.keyboard.press("Escape");
  await field.click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await field.fill("0x" + "9".repeat(40));
  await field.press("Enter");
  await expect(dialog.getByText(/Full profile unavailable/)).toBeVisible();
  await page.keyboard.press("Escape");
  await field.click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await field.fill("sharp");
  await expect(page.getByRole("option", { name: /SharpFlow/ })).toBeVisible();
  await field.press("Enter");
  await expect(dialog.getByText("Fees & Rewards")).toBeVisible();
  await page.keyboard.press("Escape");
  await field.click();
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(page.getByRole("listbox")).toContainText("SharpFlow");
});

test("recent traders ignore legacy history with unknown sources", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.addInitScript(() => {
    localStorage.setItem(
      "bckfv.recentTraders.v1",
      JSON.stringify([{ wallet: "0x" + "3".repeat(40), name: "SharpFlow" }]),
    );
  });
  await page.goto("/");
  await page.locator("nav").getByRole("button", { name: "Traders" }).click();
  await page.getByLabel("Search trader by username or 0x wallet").click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
});

test("modal backdrop requires both ends of a pointer gesture outside", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  await page.getByRole("button", { name: "Price alerts" }).click();
  const dialog = page.getByRole("dialog", { name: "Price alerts" });
  const title = dialog.getByRole("heading");
  await title.hover();
  await page.mouse.down();
  await page.mouse.move(2, 2);
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await page.mouse.down();
  await title.hover();
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(dialog).toHaveCount(0);
});

async function shortcut(
  page: Page,
  key: string,
  code: string,
  modifiers: Pick<
    KeyboardEventInit,
    "ctrlKey" | "metaKey" | "shiftKey" | "altKey"
  > = {},
) {
  return page.evaluate(
    (init) => {
      const event = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        ...init,
      });
      document.activeElement!.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { key, code, ...modifiers },
  );
}

test("non-Latin shortcuts open the palette and search without intercepting text input", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  const search = page.getByRole("textbox", { name: "Search markets" });
  await expect(search).toBeVisible();
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    expect(await shortcut(page, "л", "KeyK", modifier)).toBe(true);
    await expect(page.getByLabel("Command palette search")).toBeFocused();
    await page.keyboard.press("Escape");
  }
  expect(await shortcut(page, "z", "KeyK", { ctrlKey: true })).toBe(false);
  expect(await shortcut(page, "-", "Slash")).toBe(false);
  expect(await shortcut(page, "?", "Slash", { shiftKey: true })).toBe(false);
  expect(await shortcut(page, ".", "Slash")).toBe(true);
  await expect(search).toBeFocused();
  for (const [key, code] of [
    [".", "Slash"],
    ["о", "KeyJ"],
    ["л", "KeyK"],
    ["ы", "KeyS"],
  ])
    expect(await shortcut(page, key, code)).toBe(false);
  const altGr = { ctrlKey: true, altKey: true };
  expect(await shortcut(page, "л", "KeyK", altGr)).toBe(false);
  expect(await shortcut(page, "k", "KeyK", altGr)).toBe(false);
  await expect(search).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("non-Latin shortcuts navigate and star rows while Latin keys keep their meaning", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  const rows = page.locator(".markets tbody tr");
  await rows.first().waitFor();
  expect(await shortcut(page, "z", "KeyJ")).toBe(false);
  expect(await shortcut(page, "о", "KeyJ")).toBe(true);
  await expect(rows.first().locator(".row-title")).toBeFocused();
  expect(await shortcut(page, "j", "KeyK")).toBe(true);
  await expect(rows.nth(1).locator(".row-title")).toBeFocused();
  expect(await shortcut(page, "л", "KeyK")).toBe(true);
  await expect(rows.first().locator(".row-title")).toBeFocused();
  expect(await shortcut(page, "ы", "KeyS")).toBe(true);
  await expect(rows.first().locator(".star")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(rows.nth(1).locator(".star")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("Landscape Shift-wheel uses vertical distance first, then horizontal, and ignores zero", async ({
  page,
}) => {
  await page.goto("/?sample=1&tab=landscape");
  const map = page.getByRole("img", { name: /3D market landscape/ });
  const axis = map.locator("line").first();
  const width = () =>
    axis.evaluate((line) => (line as SVGLineElement).getTotalLength());
  const wheel = (deltaX: number, deltaY: number) =>
    map.dispatchEvent("wheel", { shiftKey: true, deltaX, deltaY });
  const initial = await width();
  await wheel(-100, 0);
  await expect.poll(width).toBeCloseTo(initial * 1.1);
  await wheel(0, 0);
  expect(await width()).toBeCloseTo(initial * 1.1);
  await wheel(-100, 100);
  await expect.poll(width).toBeCloseTo(initial);
  await wheel(100, 0);
  await expect.poll(width).toBeCloseTo(initial * 0.9);
});

for (const truncated of [true, false]) {
  test(
    "deposit running net in the table and CSV with truncated=" + truncated,
    async ({ page }) => {
      const dialog = await openDossier(page, 0, {
        cashflowSummary: {
          totalDeposited: 30000,
          totalWithdrawn: 75000,
          netDeposited: -45000,
          depositCount: 1,
          withdrawalCount: 1,
          avgDeposit: 30000,
          largestDeposit: 30000,
          largestWithdrawal: 75000,
          houseMoney: false,
          truncated,
        },
      });
      await dialog
        .locator(".dossier-tabs")
        .getByText(/Deposits/)
        .click();
      const net = dialog.locator(".cashflow-table tbody td:nth-child(4)");
      await expect(net).toHaveCount(2);
      expect
        .soft(await net.allTextContents())
        .toEqual(truncated ? ["—", "—"] : ["−$45K", "+$30K"]);
      const download = page.waitForEvent("download");
      await dialog.getByText("Export CSV").click();
      const rows = readFileSync(await (await download).path(), "utf8").split(
        "\r\n",
      );
      expect(rows).toHaveLength(3);
      expect(rows[1]).toContain(
        `"WITHDRAWAL","75000","${truncated ? "" : "-45000"}","0xabc12345"`,
      );
      expect(rows[2]).toContain(
        `"DEPOSIT","30000","${truncated ? "" : "30000"}","0xdef67890"`,
      );
    },
  );
}
