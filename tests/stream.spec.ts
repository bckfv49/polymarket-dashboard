import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { mockLiveFeeds } from "./feeds";

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
});

const book = (seq: number | undefined, bid: number, ask: number, extra = {}) =>
  JSON.stringify({
    event_type: "book",
    epoch: "a",
    seq,
    bids: [{ price: bid, size: 100 }],
    asks: [{ price: ask, size: 100 }],
    ...extra,
  });
const change = (...items: object[]) =>
  JSON.stringify({
    event_type: "price_change",
    price_changes: items.map((item) => ({
      epoch: "a",
      size: 10,
      side: "SELL",
      ...item,
    })),
  });

async function openBook(page: Page) {
  await mockLiveFeeds(page, 0, {}, true);
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/ws\/market/, (socket) =>
    socket.onMessage((m) => {
      if (m === "PING") return socket.send("PONG");
      sockets.push(socket);
    }),
  );
  await page.goto("/");
  await expect.poll(() => sockets.length).toBe(1);
  await page.getByRole("button", { name: "Market details" }).click();
  await expect.poll(() => sockets.length).toBe(2);
  const asks = page.locator("dialog .depth td.down");
  return { sockets, socket: sockets[1], asks };
}

test("an older snapshot never replaces a newer book", async ({ page }) => {
  const { socket, asks } = await openBook(page);
  socket.send(book(4, 0.6, 0.74));
  await expect(asks).toHaveText(["74¢"]);
  socket.send(change({ seq: 5, price: 0.7 }));
  await expect(asks).toHaveText(["70¢", "74¢"]);
  socket.send(book(4, 0.6, 0.9));
  socket.send(book(5, 0.6, 0.9));
  socket.send(change({ seq: 6, price: 0.72 }));
  await expect(asks).toHaveText(["70¢", "72¢", "74¢"]);
  socket.send(book(7, 0.6, 0.8));
  await expect(asks).toHaveText(["80¢"]);
});

test("losing sequence numbers resubscribes, streams without them keep working", async ({
  page,
}) => {
  const { sockets, socket, asks } = await openBook(page);
  socket.send(book(undefined, 0.6, 0.74));
  socket.send(change({ price: 0.7 }));
  await expect(asks).toHaveText(["70¢", "74¢"]);
  socket.send(book(8, 0.6, 0.75));
  await expect(asks).toHaveText(["75¢"]);
  expect(sockets).toHaveLength(2);
  socket.send(change({ price: 0.7 }));
  await expect.poll(() => sockets.length).toBe(3);
});

test("a malformed delta does not count as applied", async ({ page }) => {
  const { sockets, socket, asks } = await openBook(page);
  socket.send(book(4, 0.6, 0.74));
  await expect(asks).toHaveText(["74¢"]);
  socket.send(change({ seq: 5, price: "x" }));
  socket.send(change({ seq: 6, price: 0.7 }));
  await expect.poll(() => sockets.length).toBe(3);
});

test("a REST book older than the last streamed quote is not shown", async ({
  page,
}) => {
  const { sockets, socket, asks } = await openBook(page);
  const now = Math.floor(Date.now() / 1000);
  socket.send(book(4, 0.6, 0.74, { timestamp: String(now * 1000) }));
  await expect(asks).toHaveText(["74¢"]);
  let stampMs = (now - 5) * 1000;
  let requests = 0;
  await page.route("**/api/markets/*/book", (route) => {
    requests++;
    return route.fulfill({
      json: {
        bids: [[0.6, 5]],
        asks: [[0.91, 5]],
        timestamp: Math.floor(stampMs / 1000),
        timestampMs: stampMs,
      },
    });
  });
  await page.routeWebSocket(/\/ws\/market/, () => {});
  await sockets[1].close();
  await expect.poll(() => requests).toBeGreaterThan(1);
  const retry = page.getByRole("button", { name: "Retry order book" });
  await expect(retry).toBeVisible();
  await expect(asks).toHaveCount(0);
  stampMs = now * 1000;
  await retry.click();
  await expect(asks).toHaveText(["91¢"]);
});

test("a REST book from earlier in the same second is still older", async ({
  page,
}) => {
  const { sockets, socket, asks } = await openBook(page);
  const second = Math.floor(Date.now() / 1000) * 1000;
  socket.send(book(4, 0.6, 0.74, { timestamp: String(second + 900) }));
  await expect(asks).toHaveText(["74¢"]);
  let timestampMs = second + 100;
  await page.route("**/api/markets/*/book", (route) =>
    route.fulfill({
      json: {
        bids: [[0.6, 5]],
        asks: [[0.91, 5]],
        timestamp: second / 1000,
        timestampMs,
      },
    }),
  );
  await page.routeWebSocket(/\/ws\/market/, () => {});
  await sockets[1].close();
  const retry = page.getByRole("button", { name: "Retry order book" });
  await expect(retry).toBeVisible();
  await expect(asks).toHaveCount(0);
  timestampMs = second + 950;
  await retry.click();
  await expect(asks).toHaveText(["91¢"]);
});

test("a reconnected stream ignores a snapshot older than the last book", async ({
  page,
}) => {
  const { sockets, socket, asks } = await openBook(page);
  await page.route("**/api/markets/*/book", (route) =>
    route.fulfill({ status: 502 }),
  );
  const now = Date.now();
  const at = (ms: number, epoch: string) => ({
    epoch,
    timestamp: String(now + ms),
  });
  socket.send(book(4, 0.6, 0.74, at(500, "a")));
  await expect(asks).toHaveText(["74¢"]);
  await socket.close();
  await expect.poll(() => sockets.length).toBeGreaterThan(2);
  const next = sockets.at(-1)!;
  next.send(book(1, 0.6, 0.91, at(100, "b")));
  // The trade is published on its own and proves the snapshot was processed.
  next.send(JSON.stringify({ event_type: "last_trade_price", price: 0.33 }));
  await expect(page.locator("dialog .quote strong")).toHaveText("33%");
  await expect(asks).toHaveCount(0);
  next.send(book(2, 0.6, 0.8, at(900, "b")));
  await expect(asks).toHaveText(["80¢"]);
});

test("a crossed quote gives no signal and shallow depth keeps its real size", async ({
  page,
}) => {
  const { socket } = await openBook(page);
  const dialog = page.getByRole("dialog");
  socket.send(
    book(4, 0.6, 0.62, {
      bids: [{ price: 0.6, size: 1 }],
      asks: [{ price: 0.62, size: 0.5 }],
    }),
  );
  await expect(dialog.getByText("Peak depth $0.6")).toBeVisible();
  socket.send(book(5, 0.7, 0.62));
  await expect(dialog.getByText("Crossed book")).toBeVisible();
  await dialog.getByRole("button", { name: "Calculator", exact: true }).click();
  await dialog.getByRole("slider", { name: /fair/ }).press("End");
  await expect(dialog.getByText("this quote is unreliable")).toBeVisible();
  await expect(dialog.locator(".calc-summary dd").first()).toHaveText(
    "Unavailable",
  );
});

const lastTrade = JSON.stringify({
  event_type: "last_trade_price",
  price: 0.33,
});

test("a stream cannot take the book back past an accepted REST snapshot", async ({
  page,
}) => {
  const { sockets, socket, asks } = await openBook(page);
  const start = Date.now();
  const at = (ms: number) => ({ timestamp: String(start + ms) });
  socket.send(book(undefined, 0.6, 0.74, at(100)));
  await expect(asks).toHaveText(["74¢"]);
  let timestampMs = start + 50;
  await page.route("**/api/markets/*/book", (route) =>
    route.fulfill({
      json: {
        bids: [[0.6, 5]],
        asks: [[0.91, 5]],
        timestamp: Math.floor(timestampMs / 1000),
        timestampMs,
      },
    }),
  );
  await socket.close();
  const retry = page.getByRole("button", { name: "Retry order book" });
  await expect(retry).toBeVisible();
  await expect.poll(() => sockets.length).toBe(3);
  timestampMs = start + 900;
  await retry.click();
  await expect(asks).toHaveText(["91¢"]);

  sockets[2].send(book(undefined, 0.6, 0.8, at(300)));
  // The trade is published on its own and proves the snapshot was processed.
  sockets[2].send(lastTrade);
  await expect(page.locator("dialog .quote strong")).toHaveText("33%");
  await expect(asks).toHaveText(["91¢"]);
  sockets[2].send(book(undefined, 0.6, 0.85, at(950)));
  await expect(asks).toHaveText(["85¢"]);
});

test("a change without a sequence number never predates its book", async ({
  page,
}) => {
  const { sockets, socket, asks } = await openBook(page);
  const start = Date.now();
  const changeAt = (ms: number, price: number, extra = {}) =>
    JSON.stringify({
      ...JSON.parse(change({ price, ...extra })),
      timestamp: String(start + ms),
    });
  socket.send(book(undefined, 0.6, 0.74, { timestamp: String(start + 1600) }));
  await expect(asks).toHaveText(["74¢"]);
  socket.send(changeAt(1000, 0.7));
  socket.send(changeAt(1000, 0.71, { seq: 5 }));
  socket.send(changeAt(1600, 0.73));
  await expect(asks).toHaveText(["73¢", "74¢"]);
  socket.send(changeAt(1700, 0.72));
  await expect(asks).toHaveText(["72¢", "73¢", "74¢"]);
  expect(sockets).toHaveLength(2);
});

test("a panel resumed under a closed dialog keeps rejecting older books", async ({
  page,
}) => {
  await mockLiveFeeds(page, 0, {}, true);
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/ws\/market/, (socket) =>
    socket.onMessage((m) => {
      if (m !== "PING") sockets.push(socket);
    }),
  );
  await page.goto("/");
  await expect.poll(() => sockets.length).toBe(1);
  const start = Date.now();
  const headline = page.locator("main .quote strong");
  sockets[0].send(
    book(undefined, 0.6, 0.64, { timestamp: String(start + 900) }),
  );
  await expect(headline).toHaveText("62%");
  await page.getByRole("button", { name: "Market details" }).click();
  await expect.poll(() => sockets.length).toBe(2);
  await page.keyboard.press("Escape");
  await expect.poll(() => sockets.length).toBe(3);
  sockets[2].send(
    book(undefined, 0.4, 0.44, { timestamp: String(start + 300) }),
  );
  sockets[2].send(lastTrade);
  await expect(headline).toHaveText("33%");
});
