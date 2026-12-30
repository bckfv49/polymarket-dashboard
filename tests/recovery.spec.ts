import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { mockLiveFeeds } from "./feeds";

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
  await page.emulateMedia({ reducedMotion: "reduce" });
});

async function slowView(page: Page, action: () => Promise<void>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/assets/*.js", async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await action();
  } finally {
    release();
  }
}

test("Ctrl+K accepts typing while secondary scripts load", async ({ page }) => {
  await mockLiveFeeds(page);
  await page.goto("/");
  await page.locator(".market-panel").waitFor();
  await slowView(page, async () => {
    await page.keyboard.press("Control+k");
    await page.keyboard.type("trader");
  });
  await expect(page.getByLabel("Command palette search")).toHaveValue("trader");
});

for (const [shortcut, name, field] of [
  ["2", "Flow", "Filter whale tape"],
  ["3", "Traders", "Search trader by username or 0x wallet"],
]) {
  test(
    name + " accepts search digits immediately without triggering navigation",
    async ({ page }) => {
      await mockLiveFeeds(page);
      await page.goto("/");
      await page.locator(".market-panel").waitFor();
      await slowView(page, async () => {
        await page.keyboard.press(shortcut);
        await page.keyboard.press("/");
        await page.keyboard.type("123zx");
      });
      await expect(page.locator("nav [aria-current]")).toHaveText(name);
      await expect(page.getByLabel(field)).toHaveValue("123zx");
      await expect(page.getByLabel(field)).toBeFocused();
    },
  );
}

test("a failed refresh after an empty trade list shows a working retry", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.clock.install();
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Trades", exact: true }).click();
  await expect(dialog.getByText("No recent trades")).toBeVisible();
  const path = "**/api/markets/*/trades";
  await page.route(path, (route) => route.fulfill({ status: 502 }));
  await page.clock.fastForward(16000);
  const retry = dialog.getByRole("button", { name: "Retry trades" });
  await expect(retry).toBeVisible();
  await expect(dialog.getByText("No recent trades")).toHaveCount(0);
  await page.route(
    path,
    (route) =>
      route.fulfill({
        json: [
          {
            timestamp: 1700000000,
            side: "BUY",
            outcome: "Yes",
            price: 0.63,
            size: 50,
          },
        ],
      }),
    { times: 1 },
  );
  await retry.click();
  const trade = dialog.getByRole("cell", { name: "63¢" });
  await expect(trade).toBeVisible();
  await expect(retry).toHaveCount(0);
  await page.clock.fastForward(16000);
  await expect(dialog.getByText("Last available trades.")).toBeVisible();
  await expect(trade).toBeVisible();
});

const book = JSON.stringify({
  event_type: "book",
  seq: 4,
  epoch: "a",
  bids: [{ price: 0.72, size: 10000 }],
  asks: [{ price: 0.74, size: 10000 }],
});

async function openStream(page: Page, replyToPing: boolean) {
  await mockLiveFeeds(page, 0, {}, true);
  const start = Date.UTC(2026, 6, 18, 12);
  await page.clock.install({ time: start });
  const sockets: WebSocketRoute[] = [];
  const closed: WebSocketRoute[] = [];
  let pings = 0;
  await page.routeWebSocket(/\/ws\/market/, (socket) => {
    socket.onClose(() => {
      closed.push(socket);
    });
    socket.onMessage((message) => {
      if (message === "PING") {
        pings++;
        if (replyToPing) socket.send("PONG");
      } else {
        sockets.push(socket);
      }
    });
  });
  // Load the overview before freezing the clock, then open the socket at a known instant.
  await page.goto("/?tab=traders");
  await expect(page.locator(".feed")).toContainText("Live");
  await page.clock.pauseAt(start + 60_000);
  await page.keyboard.press("1");
  await expect.poll(() => sockets.length).toBe(1);
  return { sockets, closed, pings: () => pings };
}

test("a silent socket times out 25 seconds after open and reconnects", async ({
  page,
}) => {
  const { sockets, closed } = await openStream(page, false);
  await page.clock.fastForward(24_999);
  expect(closed).toHaveLength(0);
  await page.clock.fastForward(1);
  await expect.poll(() => closed.length).toBe(1);
  expect(sockets).toHaveLength(1);
  await page.clock.fastForward(1000);
  await expect.poll(() => sockets.length).toBe(2);
});

test("PONG keeps an otherwise idle market socket open", async ({ page }) => {
  const { sockets, closed, pings } = await openStream(page, true);
  for (let i = 1; i <= 6; i++) {
    await page.clock.fastForward(10_000);
    await expect.poll(pings).toBe(i);
  }
  expect(closed).toHaveLength(0);
  expect(sockets).toHaveLength(1);
});

test("leaving the market stops pings and pending reconnects", async ({
  page,
}) => {
  const { sockets, closed, pings } = await openStream(page, true);
  await page.keyboard.press("2");
  await expect.poll(() => closed.length).toBe(1);
  await page.clock.fastForward(30_000);
  await page.clock.fastForward(1000);
  expect(pings()).toBe(0);
  expect(sockets).toHaveLength(1);
});

test("a book update restarts the silence timeout and stale depth falls back to REST", async ({
  page,
}) => {
  const { sockets, closed } = await openStream(page, false);
  await page.clock.resume();
  await page.getByRole("button", { name: "Market details" }).click();
  await expect.poll(() => sockets.length).toBe(2);
  await expect.poll(() => closed.length).toBe(1);
  const depth = page.locator("dialog .depth");
  await expect(depth.getByText("55¢")).toBeVisible();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await page.clock.fastForward(15_000);
  sockets[1].send(book);
  await expect(depth.getByText("74¢")).toBeVisible();
  await page.clock.fastForward(24_999);
  await expect(depth.getByText("74¢")).toBeVisible();
  expect(closed).toHaveLength(1);
  await page.clock.fastForward(1);
  await expect.poll(() => closed.length).toBe(2);
  await page.clock.resume();
  await expect(page.locator("dialog .ws-pill")).toHaveCount(0);
  await expect(depth.getByText("55¢")).toBeVisible();
  await expect.poll(() => sockets.length).toBe(3);
});

test("a dropped stream requests fresh depth immediately and never replays the old simulator price", async ({
  page,
}) => {
  await mockLiveFeeds(page, 0, {}, true);
  const streams: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/ws\/market/, (socket) =>
    socket.onMessage((m) => {
      if (m === "PING") return socket.send("PONG");
      streams.push(socket);
    }),
  );
  await page.goto("/");
  await expect.poll(() => streams.length).toBe(1);
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog");
  const price = dialog.locator(".sim-readout dd").first();
  const amount = dialog.getByLabel("Simulated order size in USD");
  await amount.fill("100");
  await expect(price).toHaveText("55¢");
  await expect.poll(() => streams.length).toBe(2);
  streams[1].send(book);
  await expect(price).toHaveText("74¢");
  let reply!: () => void;
  const gate = new Promise<void>((resolve) => {
    reply = resolve;
  });
  await page.route("**/api/markets/*/book", async (route) => {
    await gate;
    await route.fulfill({
      json: {
        bids: [[0.71, 10000]],
        asks: [[0.73, 10000]],
        timestamp: Math.floor(Date.now() / 1000),
        timestampMs: Date.now(),
      },
    });
  });
  try {
    const requested = page.waitForRequest("**/api/markets/*/book", {
      timeout: 3500,
    });
    await streams[1].close();
    await requested;
    await expect(dialog.locator(".sim-readout")).toHaveCount(0);
    await expect(dialog.locator(".depth")).toHaveCount(0);
  } finally {
    reply();
  }
  await expect(price).toHaveText("73¢");
  await expect(amount).toHaveValue("100");
});

for (const fault of ["gap", "drop"]) {
  test(
    "socket retries back off and keep going after repeated " +
      fault +
      " events",
    async ({ page }) => {
      await mockLiveFeeds(page, 0, {}, true);
      const start = Date.UTC(2026, 6, 18, 12);
      await page.clock.install({ time: start });
      await page.addInitScript(
        ({ fault, book }) => {
          class Unstable extends EventTarget {
            static OPEN = 1;
            static CONNECTING = 0;
            readyState = 0;
            constructor() {
              super();
              const doc = document.documentElement;
              doc.dataset.connections = String(
                Number(doc.dataset.connections ?? 0) + 1,
              );
              queueMicrotask(() => {
                this.readyState = 1;
                this.dispatchEvent(new Event("open"));
              });
            }
            send(data: string) {
              if (data === "PING") {
                this.dispatchEvent(
                  new MessageEvent("message", { data: "PONG" }),
                );
                return;
              }
              if (fault === "drop") return this.close();
              const changes = {
                event_type: "price_change",
                price_changes: [
                  { epoch: "a", seq: 7, price: 0.5, size: 10, side: "BUY" },
                ],
              };
              for (const data of [book, JSON.stringify(changes)])
                this.dispatchEvent(new MessageEvent("message", { data }));
            }
            close() {
              if (this.readyState === 3) return;
              this.readyState = 3;
              this.dispatchEvent(new Event("close"));
            }
          }
          Object.defineProperty(window, "WebSocket", { value: Unstable });
        },
        { fault, book },
      );
      await page.goto("/?tab=traders");
      await expect(page.locator(".feed")).toContainText("Live");
      await page.clock.pauseAt(start + 60_000);
      await page.keyboard.press("1");
      const count = async () =>
        Number(await page.locator("html").getAttribute("data-connections"));
      await expect.poll(count).toBe(1);
      let connections = 1;
      for (const seconds of [1, 2, 4, 8, 16, 30, 30, 30, 30, 30]) {
        await page.clock.fastForward(seconds * 1000 - 1);
        expect(await count()).toBe(connections);
        await page.clock.fastForward(1);
        expect(await count()).toBe(++connections);
      }
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      expect(await count()).toBe(++connections);
      await page.clock.fastForward(1000);
      expect(await count()).toBe(++connections);
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", {
          configurable: true,
          value: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.clock.fastForward(60_000);
      expect(await count()).toBe(connections);
      await page.evaluate(() => {
        Reflect.deleteProperty(document, "hidden");
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(await count()).toBe(connections + 1);
    },
  );
}
