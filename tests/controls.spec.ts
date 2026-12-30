import { expect, test } from "@playwright/test";
import { mockLiveFeeds } from "./feeds";

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
});

test("triggered alerts include the day and time in UTC", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "bckfv.rules.v1",
      JSON.stringify([
        {
          id: "123",
          question: "Test market",
          outcome: "Yes",
          above: true,
          threshold: 0.45,
          hit: Date.UTC(2026, 2, 1, 0, 5, 6),
        },
      ]),
    );
  });
  await page.goto("/?sample=1");
  await page.getByRole("button", { name: "Price alerts" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Triggered Mar 1, 2026 · 00:05:06 UTC",
  );
});

test("missing WebSocket prices and sizes cannot clear valid quotes", async ({
  page,
}) => {
  await mockLiveFeeds(page, 0, {}, true);
  await page.routeWebSocket(/\/ws\/market/, (socket) => {
    socket.onMessage((message) => {
      if (message === "PING") return socket.send("PONG");
      socket.send(
        JSON.stringify([
          { event_type: "last_trade_price", price: "0.543" },
          { event_type: "last_trade_price", price: null },
          { event_type: "last_trade_price", price: " " },
          {
            event_type: "book",
            bids: [{ price: "0.52", size: "200" }],
            asks: [],
          },
          {
            event_type: "price_change",
            price_changes: [{ side: "BUY", price: "0.52", size: " " }],
          },
        ]),
      );
    });
  });
  await page.goto("/");
  await expect(page.locator(".ws-pill")).toBeVisible();
  await expect(page.locator(".quote strong")).toHaveText("54.3%");
  await expect(page.locator(".quote-strip")).toContainText("52¢");
});

test("closing a market does not add a duplicate tab to browser history", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  await page.locator("nav").getByRole("button", { name: "Landscape" }).click();
  await page.locator(".map-value").click();
  const dialog = page.getByRole("dialog", { name: "Market details" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\?sample=1&tab=landscape$/);
  await page.goBack();
  await expect(page.locator("nav [aria-current=page]")).toHaveText("Markets");
  await page.goForward();
  await expect(page.locator("nav [aria-current=page]")).toHaveText("Landscape");
  await expect(page.locator(".notice a")).toHaveAttribute(
    "href",
    /\?tab=landscape$/,
  );
});

test("slash targets the active search and Escape never erases a hidden filter", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.goto("/");
  const field = page.getByLabel("Search markets");
  await field.fill("bitcoin");
  const nav = page.locator("nav");
  await nav.getByRole("button", { name: "Flow" }).click();
  await page.keyboard.press("/");
  await expect(page.getByLabel("Filter whale tape")).toBeFocused();
  await page.keyboard.press("Escape");
  await nav.getByRole("button", { name: "Traders" }).click();
  await page.keyboard.press("/");
  await expect(
    page.getByLabel("Search trader by username or 0x wallet"),
  ).toBeFocused();
  await nav.getByRole("button", { name: "Markets" }).click();
  await expect(field).toHaveValue("bitcoin");
});

test("blank limits are not zero and startup filters can be turned off", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  const filters = page.getByRole("button", { name: /Filters/ });
  const min = page.getByLabel("Min probability");
  const save = page.getByLabel("Use these filters on startup");
  const apply = page.getByRole("button", { name: "Apply filters" });
  await filters.click();
  await min.clear();
  await expect(min).toHaveValue("");
  await apply.click();
  await expect(min).toBeVisible();
  await min.fill("25");
  await save.check();
  await apply.click();
  await page.locator("nav").getByRole("button", { name: "Watchlist" }).click();
  await page.locator("nav").getByRole("button", { name: "Markets" }).click();
  await filters.click();
  await expect(save).toBeChecked();
  await save.uncheck();
  await apply.click();
  // Applied filters stay in the address, so start from a clean link.
  await page.goto("/?sample=1");
  await filters.click();
  await expect(min).toHaveValue("2");
});

test("a second tab sees watchlist and trader history edits without a reload", async ({
  page,
  context,
}) => {
  const second = await context.newPage();
  await second.route("https://**/*", (route) => route.abort());
  await mockLiveFeeds(page);
  await mockLiveFeeds(second);
  await Promise.all([page.goto("/"), second.goto("/?tab=traders")]);
  const nav = page.locator("nav");
  await second.getByLabel("Search trader by username or 0x wallet").waitFor();
  await page.locator(".market-panel .star").click();
  await expect(second.locator("nav").getByText("Watchlist")).toContainText("1");
  await nav.getByRole("button", { name: "Traders" }).click();
  const input = page.getByLabel("Search trader by username or 0x wallet");
  await input.fill("sharp");
  await page.getByRole("option", { name: /SharpFlow/ }).click();
  await expect(page.getByText("Fees & Rewards")).toBeVisible();
  await second.getByLabel("Search trader by username or 0x wallet").click();
  await expect(second.getByRole("option", { name: /SharpFlow/ })).toBeVisible();
  await second.getByRole("button", { name: "Clear recent traders" }).click();
  await page.keyboard.press("Escape");
  await input.click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await second.close();
});

for (const key of ["Control+k", "Meta+k"]) {
  test(
    key + " toggles the palette from a focused search field",
    async ({ page }) => {
      await page.goto("/?sample=1");
      await page.getByLabel("Search markets").fill("bitcoin");
      await page.keyboard.press(key);
      await expect(page.getByLabel("Command palette search")).toBeFocused();
      await page.keyboard.press(key);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByLabel("Search markets")).toHaveValue("bitcoin");
    },
  );
}

test("Escape closes only the top dialog over market details", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  const details = page.getByRole("dialog", { name: "Market details" });
  for (const [control, title] of [
    ["Compare markets", "Compare markets"],
    ["Set price alert", "Set price alert"],
  ]) {
    await details.getByRole("button", { name: control }).click();
    const top = page.getByRole("dialog", { name: title });
    await expect(top).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(top).toHaveCount(0);
    await expect(details).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
});

test("a repeated close stays on the tab that opened the market", async ({
  page,
}) => {
  await page.goto("/?sample=1&tab=landscape");
  await page.getByRole("button", { name: "Markets", exact: true }).click();
  await page.locator(".markets tbody tr").first().click();
  const close = page
    .getByRole("dialog")
    .getByRole("button", { name: "Close", exact: true });
  await close.evaluate(async (button: HTMLButtonElement) => {
    button.click();
    await Promise.resolve();
    button.click();
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).hash).toBe("");
  // Let a second traversal land before checking the tab.
  await page.waitForTimeout(300);
  await expect(page.locator("nav [aria-current]")).toHaveText("Markets");
});

test("returning to the tab refreshes quotes only after they expire", async ({
  page,
}) => {
  await page.clock.install();
  await mockLiveFeeds(page);
  let requests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/markets") requests++;
  });
  await page.goto("/");
  await page.locator(".market-panel").waitFor();
  const before = requests;
  async function away(ms: number) {
    for (const hidden of [true, false]) {
      await page.evaluate((value) => {
        Object.defineProperty(document, "hidden", {
          configurable: true,
          value,
        });
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          value: value ? "hidden" : "visible",
        });
        document.dispatchEvent(
          new Event("visibilitychange", { bubbles: true }),
        );
      }, hidden);
      if (hidden) await page.clock.runFor(ms);
    }
    await page.clock.runFor(500);
  }
  await away(30_000);
  expect(requests).toBe(before);
  await away(200_000);
  await expect.poll(() => requests).toBe(before + 1);
});

test("the palette offers a CSV export only when markets are listed", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  const exportOption = page.getByRole("option", { name: /Export filtered/ });
  for (const [term, count] of [
    ["", 1],
    ["zzzzqq", 0],
  ] as const) {
    await page.getByLabel("Search markets").fill(term);
    await page.getByRole("button", { name: "Open command palette" }).click();
    await page.getByLabel("Command palette search").fill("export");
    await expect(exportOption).toHaveCount(count);
    await page.getByRole("button", { name: "Close" }).click();
  }
});

test("holder tables with ten full rows fit every dialog width", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  const holder = (_: unknown, i: number) => ({
    wallet: "0x" + String(i).repeat(40),
    name: "TheReturnOfDarthMaul" + i,
    amount: 3011596.36,
    verified: false,
    avgPrice: 0.8147,
    totalPnl: -143200,
  });
  await page.route("**/api/markets/*/holders", (route) =>
    route.fulfill({
      json: {
        openInterest: 3790000,
        yes: Array.from({ length: 10 }, holder),
        no: Array.from({ length: 10 }, holder),
      },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Holders", exact: true }).click();
  await expect(dialog.locator(".holder-btn")).toHaveCount(20);
  for (const width of [320, 390, 601, 768, 900, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      String(width),
    ).toBeLessThanOrEqual(1);
    const name = await dialog.locator(".holder-btn span").first().boundingBox();
    expect(name!.width, String(width)).toBeGreaterThan(60);
  }
});
