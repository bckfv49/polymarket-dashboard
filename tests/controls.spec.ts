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
  await page.reload();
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
