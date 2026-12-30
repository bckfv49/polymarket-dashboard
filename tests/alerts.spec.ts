import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { mockLiveFeeds } from "./feeds";

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
});

const storage = "bckfv.rules.v1";
const rule = {
  id: "901",
  question: "First round",
  outcome: "North",
  threshold: 0.7,
  above: true,
};

async function setup(
  page: Page,
  overview: { timestamp: number; price: number },
) {
  await mockLiveFeeds(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  const streams: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/ws\/market/, (socket) =>
    socket.onMessage((m) => {
      if (m === "PING") return socket.send("PONG");
      streams.push(socket);
    }),
  );
  await page.route("**/api/markets", (route) =>
    route.fulfill({
      json: {
        source: "live",
        timestamp: overview.timestamp,
        markets: [
          {
            ...demo.markets[0],
            id: "901",
            token: "901",
            question: "First round",
            outcomes: ["North", "South"],
            probability: overview.price,
            volume: 500000,
            end: null,
          },
        ],
      },
    }),
  );
  await page.goto("/");
  await expect(page.locator(".select-market")).toContainText("First round");
  await expect.poll(() => streams.length).toBe(1);
  return streams;
}

const book = (mid: number, at = Date.now()) =>
  JSON.stringify({
    event_type: "book",
    timestamp: String(at),
    bids: [{ price: mid - 0.01, size: 10 }],
    asks: [{ price: mid + 0.01, size: 10 }],
  });
const stored = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), storage);

test("one market holds several alerts with an explicit direction", async ({
  page,
}) => {
  await page.addInitScript(
    ([key, rules]) => {
      localStorage.getItem(key) ?? localStorage.setItem(key, rules);
    },
    [storage, JSON.stringify([rule])],
  );
  const now = Math.floor(Date.now() / 1000);
  const streams = await setup(page, { timestamp: now - 90, price: 0.6 });
  streams[0].send(book(0.62));
  await expect(page.locator(".quote strong")).toHaveText("62%");
  await page.getByRole("button", { name: "Edit alert" }).click();
  const dialog = page.getByRole("dialog", { name: "Set price alert" });
  await expect(dialog.getByText("Live 62%")).toBeVisible();
  await expect(dialog.getByLabel("Target probability")).toHaveValue("70");
  await dialog.getByRole("button", { name: "Add another" }).click();
  await expect(dialog.getByLabel("Target probability")).toHaveValue("67");
  await dialog.getByLabel("Target probability").fill("61");
  const below = dialog.getByRole("button", { name: "At or below" });
  await expect(below).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "At or above" }).click();
  await dialog.getByRole("button", { name: "Save alert" }).click();
  expect(
    await dialog
      .getByLabel("Target probability")
      .evaluate((el: HTMLInputElement) => el.validationMessage),
  ).toBe("The price is already above this target.");
  await below.click();
  await dialog.getByRole("button", { name: "Save alert" }).click();
  await expect(dialog).toHaveCount(0);
  const rules = await stored(page);
  expect(rules).toMatchObject([{ threshold: 0.61, above: false }, rule]);
  expect(rules[0].baselineAt).toBeGreaterThanOrEqual(now);
  await page.reload();
  await page.getByRole("button", { name: "Price alerts" }).click();
  const list = page.getByRole("dialog", { name: "Price alerts" });
  await expect(list.locator(".rule")).toHaveCount(2);
  await expect(list).toContainText("North ≤ 61%");
  await expect(list).toContainText("North ≥ 70%");
  await list.getByRole("button", { name: "Delete alert" }).first().click();
  await expect(list.locator(".rule")).toHaveCount(1);
  expect(await stored(page)).toMatchObject([rule]);
});

for (const popover of [true, false])
  test(
    "a live price triggers an alert that stays clickable over an open dialog" +
      (popover ? "" : " without popover support"),
    async ({ page }) => {
      if (!popover)
        await page.addInitScript(() => {
          Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
        });
      await page.addInitScript(
        ([key, rules]) => localStorage.setItem(key, rules),
        [storage, JSON.stringify([rule])],
      );
      const now = Math.floor(Date.now() / 1000);
      const streams = await setup(page, { timestamp: now, price: 0.6 });
      await page.getByRole("button", { name: "Market details" }).click();
      await expect.poll(() => streams.length).toBe(2);
      streams[1].send(book(0.65));
      await expect(page.locator("dialog .quote strong")).toHaveText("65%");
      const toast = page.locator(".alert-toast");
      await expect(toast).toHaveCount(0);
      streams[1].send(book(0.72));
      await expect(toast).toBeVisible();
      const onTop = () =>
        toast.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return (
            document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            ) === el
          );
        });
      await expect.poll(onTop).toBe(true);
      // A dialog opened later must not cover the toast either.
      await page
        .getByRole("dialog", { name: "Market details" })
        .getByRole("button", { name: "Edit alert" })
        .click();
      await expect(
        page.getByRole("dialog", { name: "Set price alert" }),
      ).toBeVisible();
      await expect.poll(onTop).toBe(true);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(onTop).toBe(true);
      await toast.click();
      const list = page.getByRole("dialog", { name: "Price alerts" });
      await expect(list).toContainText(/Triggered .* UTC at 72%/);
      await expect(toast).toHaveCount(0);
    },
  );

test("a tab with an older snapshot leaves a newer alert alone", async ({
  page,
  context,
}) => {
  const now = Math.floor(Date.now() / 1000);
  const second = await context.newPage();
  await second.route("https://**/*", (route) => route.abort());
  const overview = { timestamp: now - 90, price: 0.75 };
  await setup(second, overview);
  const streams = await setup(page, { timestamp: now - 90, price: 0.6 });
  streams[0].send(book(0.62));
  await expect(page.locator(".quote strong")).toHaveText("62%");
  await page.getByRole("button", { name: "Set price alert" }).click();
  await page.getByLabel("Target probability").fill("70");
  await page.getByRole("button", { name: "Save alert" }).click();
  await expect(second.locator(".alarm b")).toHaveText("1");
  await expect(second.locator(".alert-toast")).toHaveCount(0);
  expect((await stored(second))[0].hit).toBeUndefined();
  overview.timestamp = Math.floor(Date.now() / 1000) + 1;
  await second.getByRole("button", { name: "Refresh data" }).click();
  await expect(second.locator(".alert-toast")).toBeVisible();
});

test("alerts explain closed and unreachable markets", async ({ page }) => {
  const rules = ["903", "904"].map((id) => ({ ...rule, id, question: id }));
  await page.addInitScript(
    ([key, rules]) => localStorage.setItem(key, rules),
    [storage, JSON.stringify(rules)],
  );
  await page.route("**/api/markets/903", (route) =>
    route.fulfill({ status: 404 }),
  );
  await setup(page, { timestamp: 1, price: 0.6 });
  await page.route("**/api/markets/903", (route) =>
    route.fulfill({ status: 404 }),
  );
  await page.route("**/api/markets/904", (route) =>
    route.fulfill({ status: 502 }),
  );
  await page.reload();
  await page.getByRole("button", { name: "Price alerts" }).click();
  const rows = page.getByRole("dialog").locator(".rule");
  await expect(rows.nth(0)).toContainText("Market closed");
  await expect(rows.nth(1)).toContainText("Quote unavailable");
});

test("system notifications are asked for only after a click", async ({
  page,
}) => {
  await page.addInitScript(
    ([key, rules]) => {
      localStorage.setItem(key, rules);
      const log: string[] = [];
      class Fake {
        static permission = "default";
        static async requestPermission() {
          log.push("ask");
          return (Fake.permission = "granted");
        }
        constructor(title: string, options: { body: string }) {
          log.push(title + " | " + options.body);
        }
      }
      Object.assign(window, { Notification: Fake, notificationLog: log });
    },
    [storage, JSON.stringify([rule])],
  );
  const log = () =>
    page.evaluate(
      () =>
        (window as unknown as { notificationLog: string[] }).notificationLog,
    );
  const now = Math.floor(Date.now() / 1000);
  const streams = await setup(page, { timestamp: now, price: 0.6 });
  expect(await log()).toEqual([]);
  await page.getByRole("button", { name: "Price alerts" }).click();
  await page.getByRole("button", { name: "Turn on system" }).click();
  await expect(
    page.getByRole("button", { name: "Turn off system" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  streams[0].send(book(0.71));
  await expect(page.locator(".alert-toast")).toBeVisible();
  expect(await log()).toEqual(["ask", "First round | North ≥ 70%. Now 71%"]);
});
