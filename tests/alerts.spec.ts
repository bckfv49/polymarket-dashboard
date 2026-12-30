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
  others: { id: string; question: string; probability: number }[] = [],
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
          { id: "901", question: "First round", probability: overview.price },
          ...others,
        ].map((m) => ({
          ...demo.markets[0],
          ...m,
          token: m.id,
          outcomes: ["North", "South"],
          volume: 500000,
          end: null,
        })),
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
  expect(rules[0].baselineAtMs).toBeGreaterThanOrEqual(now * 1000);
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

test("switching markets never checks an alert against the previous market's price", async ({
  page,
}) => {
  const other = { ...rule, id: "902", question: "Second round" };
  await page.addInitScript(
    ([key, rules]) => localStorage.setItem(key, rules),
    [storage, JSON.stringify([other])],
  );
  const now = Math.floor(Date.now() / 1000);
  const streams = await setup(page, { timestamp: now, price: 0.6 }, [
    { id: "902", question: "Second round", probability: 0.4 },
  ]);
  streams[0].send(book(0.85));
  const headline = page.locator(".quote strong");
  await expect(headline).toHaveText("85%");

  await page.locator(".select-market").click();
  await page.locator(".picker-list").getByText("Second round").click();
  await expect(page.locator(".select-market")).toContainText("Second round");
  await expect(headline).toHaveText("40%");
  // The second stream is connected but has not sent a book yet.
  await expect.poll(() => streams.length).toBe(2);
  const toast = page.locator(".alert-toast");
  await expect(toast).toHaveCount(0);
  expect((await stored(page))[0].hit).toBeUndefined();

  streams[1].send(book(0.42));
  await expect(headline).toHaveText("42%");
  await expect(toast).toHaveCount(0);
  streams[1].send(book(0.72));
  await expect(toast).toBeVisible();
  expect((await stored(page))[0].hitPrice).toBe(0.72);
});

test("a snapshot from earlier in the same second does not trigger a new alert", async ({
  page,
  context,
}) => {
  const second = await context.newPage();
  await second.route("https://**/*", (route) => route.abort());
  const old = Math.floor(Date.now() / 1000) - 90;
  const overview = { timestamp: old, price: 0.75 };
  await setup(second, overview);
  const streams = await setup(page, { timestamp: old, price: 0.6 });
  const start = Math.floor(Date.now() / 1000) + 5;
  streams[0].send(book(0.62, start * 1000 + 900));
  await expect(page.locator(".quote strong")).toHaveText("62%");
  await page.getByRole("button", { name: "Set price alert" }).click();
  await page.getByLabel("Target probability").fill("70");
  await page.getByRole("button", { name: "Save alert" }).click();
  await expect(second.locator(".alarm b")).toHaveText("1");

  Object.assign(overview, { timestamp: start, price: 0.76 });
  await second.getByRole("button", { name: "Refresh data" }).click();
  await expect(second.locator(".quote strong")).toHaveText("76%");
  await expect(second.locator(".alert-toast")).toHaveCount(0);
  expect((await stored(second))[0].hit).toBeUndefined();

  Object.assign(overview, { timestamp: start + 1, price: 0.77 });
  await second.getByRole("button", { name: "Refresh data" }).click();
  await expect(second.locator(".alert-toast")).toBeVisible();
});

test("a tab that missed an edit uses the stored target, not its own copy", async ({
  page,
  context,
}) => {
  await page.addInitScript(
    ([key, rules]) => {
      localStorage.getItem(key) ?? localStorage.setItem(key, rules);
    },
    [storage, JSON.stringify([rule])],
  );
  const now = Math.floor(Date.now() / 1000);
  await setup(page, { timestamp: now, price: 0.6 });
  const second = await context.newPage();
  await second.route("https://**/*", (route) => route.abort());
  // The storage event has not reached this tab yet.
  await second.addInitScript(() =>
    window.addEventListener("storage", (e) => e.stopImmediatePropagation()),
  );
  const streams = await setup(second, { timestamp: now, price: 0.6 });
  streams[0].send(book(0.62));
  const headline = second.locator(".quote strong");
  await expect(headline).toHaveText("62%");

  await page.getByRole("button", { name: "Edit alert" }).click();
  await page.getByLabel("Target probability").fill("80");
  await page.getByRole("button", { name: "Save alert" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  streams[0].send(book(0.75));
  await expect(headline).toHaveText("75%");
  await expect(second.locator(".alert-toast")).toHaveCount(0);
  const [kept] = await stored(second);
  expect(kept.threshold).toBe(0.8);
  expect(kept.hit).toBeUndefined();
  expect(kept.hitPrice).toBeUndefined();

  streams[0].send(book(0.82));
  await expect(second.locator(".alert-toast")).toBeVisible();
  expect((await stored(second))[0]).toMatchObject({
    threshold: 0.8,
    hitPrice: 0.82,
  });
});

for (const inDialog of [false, true])
  test(`a triggered alert is announced by a region that was already ${inDialog ? "in the open dialog" : "on the page"}`, async ({
    page,
  }) => {
    await page.addInitScript(
      ([key, rules]) => localStorage.setItem(key, rules),
      [storage, JSON.stringify([rule])],
    );
    const now = Math.floor(Date.now() / 1000);
    const streams = await setup(page, { timestamp: now, price: 0.6 });
    if (inDialog) {
      await page.getByRole("button", { name: "Market details" }).click();
      await expect.poll(() => streams.length).toBe(2);
    }
    const region = page.locator(
      `${inDialog ? "dialog" : "body"} > .alert-status`,
    );
    await expect(region).toHaveCount(1);
    await expect(region).toHaveAttribute("role", "status");
    await expect(region).toBeEmpty();
    await region.evaluate((el) => (el.dataset.before = "yes"));
    streams.at(-1)!.send(book(0.72));
    await expect(region).toHaveText("1 triggered · First round");
    await expect(region).toHaveAttribute("data-before", "yes");
    await expect(region.getByRole("button")).toBeInViewport({ ratio: 1 });
  });

test("a phone can reach every one of a dozen alerts for one market", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const rules = Array.from({ length: 12 }, (_, i) => ({
    ...rule,
    key: "r" + i,
    threshold: 0.7 + i / 100,
  }));
  await page.addInitScript(
    ([key, rules]) => localStorage.setItem(key, rules),
    [storage, JSON.stringify(rules)],
  );
  await setup(page, {
    timestamp: Math.floor(Date.now() / 1000),
    price: 0.6,
  });
  await page.getByRole("button", { name: "Edit alert" }).click();
  const dialog = page.getByRole("dialog", { name: "Set price alert" });
  const picker = dialog.getByRole("group", { name: "Alerts for this market" });
  await expect(picker.getByRole("button")).toHaveCount(13);
  for (const button of await picker.getByRole("button").all()) {
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  for (const box of [dialog, picker])
    expect(
      await box.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2);
  const add = picker.getByRole("button", { name: "Add another" });
  await add.click();
  await expect(add).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByText("12 / 25")).toBeVisible();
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

const trade = (price: number, at = Date.now()) =>
  JSON.stringify({
    event_type: "last_trade_price",
    timestamp: String(at),
    price: String(price),
  });
const wideBook = (bid: number, ask: number, at = Date.now()) =>
  JSON.stringify({
    event_type: "book",
    timestamp: String(at),
    bids: [{ price: bid, size: 10 }],
    asks: [{ price: ask, size: 10 }],
  });

/** Saves a rule the way another tab would, by default against a quote a minute old. */
const saveElsewhere = (page: Page, quoteAgeMs = 60000) =>
  page.evaluate(
    ([key, rule, quoteAgeMs]) => {
      const createdAt = Date.now();
      const rules = [
        { ...rule, key: "a", createdAt, baselineAtMs: createdAt - quoteAgeMs },
      ];
      localStorage.setItem(key, JSON.stringify(rules));
      window.dispatchEvent(new StorageEvent("storage", { key }));
    },
    [storage, rule, quoteAgeMs] as const,
  );
// Longer than the publishing interval, so the next message is published alone.
const published = 400;

test("a new trade does not make an earlier midpoint look new to an alert", async ({
  page,
}) => {
  const now = Math.floor(Date.now() / 1000);
  const [stream] = await setup(page, { timestamp: now - 90, price: 0.6 });
  const headline = page.locator(".quote strong");
  const toast = page.locator(".alert-toast");
  const deep = JSON.parse(book(0.75));
  for (let i = 1; i < 20; i++)
    deep.bids.push({ price: 0.74 - i / 100, size: 10 });
  stream.send(JSON.stringify(deep));
  await expect(headline).toHaveText("75%");
  // A change below the visible levels is not published and renews nothing.
  stream.send(
    JSON.stringify({
      event_type: "price_change",
      timestamp: String(Date.now()),
      price_changes: [{ side: "BUY", price: 0.01, size: 5 }],
    }),
  );
  await page.waitForTimeout(50);
  await saveElsewhere(page);
  await expect(page.locator(".alarm b")).toHaveText("1");

  stream.send(trade(0.62));
  await page.waitForTimeout(published);
  // A wide book hands the headline to the trade, which proves it was read.
  stream.send(wideBook(0.5, 0.9));
  await expect(headline).toHaveText("62%");
  await expect(toast).toHaveCount(0);
  expect((await stored(page))[0].hit).toBeUndefined();

  stream.send(book(0.76));
  await expect(toast).toBeVisible();
  expect((await stored(page))[0].hitPrice).toBe(0.76);
});

const priceChange = (side: "BUY" | "SELL", price: number, size: number) =>
  JSON.stringify({
    event_type: "price_change",
    timestamp: String(Date.now()),
    price_changes: [{ side, price, size }],
  });

test("a deeper level changing size does not renew the midpoint for an alert", async ({
  page,
  context,
}) => {
  const now = Math.floor(Date.now() / 1000);
  const second = await context.newPage();
  await second.route("https://**/*", (route) => route.abort());
  const streams = await setup(second, { timestamp: now - 90, price: 0.6 });
  await second.getByRole("button", { name: "Market details" }).click();
  await expect.poll(() => streams.length).toBe(2);
  const dialog = second.getByRole("dialog", { name: "Market details" });
  const sizes = dialog.locator(".depth table").first().locator("tbody tr");
  const age = dialog.locator(".quote-age").first();
  const deep = JSON.parse(book(0.75, (now - 65) * 1000));
  deep.bids.push({ price: 0.69, size: 3 });
  streams[1].send(JSON.stringify(deep));
  await expect(dialog.locator(".quote strong")).toHaveText("75%");
  await expect(age).toHaveText("Live midpoint · 1m ago");
  await expect(sizes.nth(1)).toContainText("69¢3");

  await setup(page, { timestamp: now - 90, price: 0.6 });
  await page.getByRole("button", { name: "Set price alert" }).click();
  await page.getByLabel("Target probability").fill("70");
  await page.getByRole("button", { name: "Save alert" }).click();
  await expect(second.locator(".alarm b")).toHaveText("1");

  const toast = second.locator(".alert-toast");
  streams[1].send(priceChange("BUY", 0.69, 7));
  await expect(sizes.nth(1)).toContainText("69¢7");
  await expect(age).toHaveText("Live midpoint · 1m ago");
  await expect(toast).toHaveCount(0);
  expect((await stored(second))[0].hit).toBeUndefined();

  streams[1].send(priceChange("BUY", 0.75, 5));
  await expect(toast).toBeVisible();
  await expect(age).toHaveText("Live midpoint · just now");
  expect((await stored(second))[0].hitPrice).toBe(0.755);
});

test("a hidden level and a trade do not renew the midpoint for an alert", async ({
  page,
}) => {
  const now = Math.floor(Date.now() / 1000);
  const [stream] = await setup(page, { timestamp: now - 90, price: 0.6 });
  const headline = page.locator(".quote strong");
  const toast = page.locator(".alert-toast");
  await saveElsewhere(page, 0);
  await expect(page.locator(".alarm b")).toHaveText("1");
  // A delayed book, older than the quote the rule was set against.
  const deep = JSON.parse(book(0.75, Date.now() - 30000));
  for (let i = 1; i < 20; i++)
    deep.bids.push({ price: 0.74 - i / 100, size: 10 });
  stream.send(JSON.stringify(deep));
  await expect(headline).toHaveText("75%");
  await expect(toast).toHaveCount(0);

  stream.send(priceChange("BUY", 0.01, 5));
  stream.send(trade(0.62));
  await page.waitForTimeout(published);
  // A wide book hands the headline to the trade, which proves it was read.
  stream.send(wideBook(0.5, 0.9));
  await expect(headline).toHaveText("62%");
  await expect(toast).toHaveCount(0);
  expect((await stored(page))[0].hit).toBeUndefined();

  stream.send(book(0.76));
  await expect(toast).toBeVisible();
  expect((await stored(page))[0].hitPrice).toBe(0.76);
});

test("a new wide book does not make an earlier trade look new to an alert", async ({
  page,
}) => {
  const now = Math.floor(Date.now() / 1000);
  const [stream] = await setup(page, { timestamp: now - 90, price: 0.6 });
  const headline = page.locator(".quote strong");
  const toast = page.locator(".alert-toast");
  stream.send(wideBook(0.5, 0.9));
  stream.send(trade(0.75));
  await expect(headline).toHaveText("75%");
  await page.waitForTimeout(50);
  await saveElsewhere(page);
  await expect(page.locator(".alarm b")).toHaveText("1");

  stream.send(wideBook(0.45, 0.9));
  await page.waitForTimeout(published);
  stream.send(trade(0.62));
  await expect(headline).toHaveText("62%");
  await expect(toast).toHaveCount(0);
  expect((await stored(page))[0].hit).toBeUndefined();

  stream.send(trade(0.76));
  await expect(toast).toBeVisible();
  expect((await stored(page))[0].hitPrice).toBe(0.76);
});

test("an alert saved within its snapshot's second fires on the next live price", async ({
  page,
}) => {
  const now = Math.floor(Date.now() / 1000);
  const [stream] = await setup(page, { timestamp: now, price: 0.6 });
  await page.clock.setFixedTime(now * 1000 + 200);
  await page.getByRole("button", { name: "Set price alert" }).click();
  await page.getByLabel("Target probability").fill("70");
  await page.getByRole("button", { name: "Save alert" }).click();
  await expect(page.locator(".alarm b")).toHaveText("1");

  const toast = page.locator(".alert-toast");
  stream.send(book(0.75, now * 1000 + 100));
  await expect(page.locator(".quote strong")).toHaveText("75%");
  await expect(toast).toHaveCount(0);

  stream.send(book(0.76, now * 1000 + 300));
  await expect(toast).toBeVisible();
  expect((await stored(page))[0].hitPrice).toBe(0.76);
});

test("a target lowered in another tab fires before the storage event arrives", async ({
  page,
  context,
}) => {
  await page.addInitScript(
    ([key, rules]) => {
      localStorage.getItem(key) ?? localStorage.setItem(key, rules);
    },
    [storage, JSON.stringify([{ ...rule, threshold: 0.8 }])],
  );
  const now = Math.floor(Date.now() / 1000);
  await setup(page, { timestamp: now, price: 0.6 });
  const second = await context.newPage();
  await second.route("https://**/*", (route) => route.abort());
  await second.addInitScript(() =>
    window.addEventListener("storage", (e) => e.stopImmediatePropagation()),
  );
  const [stream] = await setup(second, { timestamp: now, price: 0.6 });
  stream.send(book(0.62));
  await expect(second.locator(".quote strong")).toHaveText("62%");

  await page.getByRole("button", { name: "Edit alert" }).click();
  await page.getByLabel("Target probability").fill("70");
  await page.getByRole("button", { name: "Save alert" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Tabs may live in separate processes, so the write needs a moment to arrive.
  await expect.poll(async () => (await stored(second))[0].threshold).toBe(0.7);

  stream.send(book(0.75));
  await expect(second.locator(".alert-toast")).toBeVisible();
  expect(await stored(second)).toMatchObject([
    { threshold: 0.7, hitPrice: 0.75 },
  ]);
});
