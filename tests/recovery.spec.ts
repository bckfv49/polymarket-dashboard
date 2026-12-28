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

test("a dropped stream requests fresh depth immediately and never replays the old simulator price", async ({
  page,
}) => {
  await mockLiveFeeds(page, 0, {}, true);
  const streams: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/ws\/market/, (socket) =>
    socket.onMessage((m) => {
      if (m !== "PING") streams.push(socket);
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
    "socket retries back off and stop after repeated " + fault + " events",
    async ({ page }) => {
      await mockLiveFeeds(page, 0, {}, true);
      await page.clock.install();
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
              if (data === "PING") return;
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
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute(
        "data-connections",
        /\d+/,
      );
      await page.clock.runFor(3500);
      const count = async () =>
        Number(await page.locator("html").getAttribute("data-connections"));
      expect(await count()).toBeLessThanOrEqual(4);
      for (let i = 0; i < 10; i++) await page.clock.fastForward(31000);
      expect(await count()).toBe(9);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      expect(await count()).toBe(10);
    },
  );
}
