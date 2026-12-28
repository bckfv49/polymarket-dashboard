import { expect, test } from "@playwright/test";

test("the project URL keeps demo navigation and assets under the same prefix", async ({
  page,
  baseURL,
}) => {
  const outside: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.href.startsWith(baseURL!)) return route.continue();
    if (url.hostname !== "polymarket-upload.s3.us-east-2.amazonaws.com")
      outside.push(url.href);
    return route.abort();
  });
  await page.goto("./?sample=1");
  await expect(page.locator(".feed")).toContainText("Sample");
  await expect(page.locator(".series").first()).toBeVisible();
  await expect(page.locator(".brand img")).toHaveJSProperty("complete", true);
  expect(
    await page
      .locator(".brand img")
      .evaluate((el: HTMLImageElement) => el.naturalWidth),
  ).toBeGreaterThan(0);
  await page.locator(".row-title").first().click();
  await expect(page).toHaveURL(/\?sample=1#\d+$/);
  await page.reload();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new URL("?sample=1", baseURL).href);
  expect(
    await page
      .getByText("Return to live feed")
      .evaluate((a: HTMLAnchorElement) => a.href),
  ).toBe(baseURL);
  expect(outside).toEqual([]);
});

test("the active tab survives refresh and browser navigation under the project prefix", async ({
  page,
  baseURL,
}) => {
  await page.route("https://**/*", (route) => route.abort());
  await page.goto("./?sample=1");
  const nav = page.locator("nav");
  const active = nav.locator('[aria-current="page"]');
  for (const name of ["Flow", "Traders", "Landscape", "Watchlist"]) {
    await nav.getByRole("button", { name }).click();
    await page.reload();
    await expect(active).toHaveText(name);
    await expect(page.locator(".feed")).toContainText("Sample");
  }
  await page.goBack();
  await expect(active).toHaveText("Landscape");
  await page.goForward();
  await expect(active).toHaveText("Watchlist");
  await page.keyboard.press("1");
  await expect(active).toHaveText("Markets");
  await expect(page).toHaveURL(new URL("?sample=1", baseURL).href);
});

test("the static build loads the dated sample after an upstream outage", async ({
  page,
}) => {
  await page.route("https://**/*", (route) => route.abort());
  const snapshot = page.waitForResponse(/\/assets\/sample-[\w-]+\.json$/);
  await page.goto("./");
  expect((await snapshot).ok()).toBe(true);
  await expect(page.locator(".feed")).toContainText("Sample");
  await expect(page.locator(".notice")).toContainText("Live feed unavailable");
  await expect(page.locator(".series").first()).toBeVisible();
});

test("the trader bundle loads on demand under the Pages prefix while market quotes are offline", async ({
  page,
  baseURL,
}) => {
  const bundles: string[] = [];
  page.on("request", (request) => {
    if (/\/WalletModal-[\w-]+\.js$/.test(request.url()))
      bundles.push(request.url());
  });
  await page.route("https://**/*", (route) => {
    const url = new URL(route.request().url());
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (url.pathname === "/v2/leaderboard")
      return route.fulfill({
        headers,
        json: {
          data: [
            {
              user_id: "0x" + "7".repeat(40),
              user_name: "MarketReader",
              volume: 1000,
              pnl: 100,
            },
          ],
        },
      });
    if (url.pathname === "/v2/user-stats")
      return route.fulfill({
        headers,
        json: { data: { all_time_pnl: { economic_pnl: 100, fees_paid: -12 } } },
      });
    return route.abort();
  });
  await page.goto("./?tab=traders");
  await expect(page.locator(".feed")).toContainText("Sample");
  const trader = page.getByRole("button", { name: "Inspect MarketReader" });
  await expect(trader).toBeVisible();
  expect(bundles).toHaveLength(0);
  await trader.click();
  const dialog = page.getByRole("dialog", { name: "Wallet positions" });
  await dialog.getByText("Fees & Rewards").click();
  await expect(dialog.locator(".deposit-kpis")).toContainText("−$12");
  await page.keyboard.press("Escape");
  await trader.click();
  await expect(dialog).toBeVisible();
  expect(bundles).toHaveLength(1);
  expect(bundles[0].startsWith(baseURL!)).toBe(true);
});
