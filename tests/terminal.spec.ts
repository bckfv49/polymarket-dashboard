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
