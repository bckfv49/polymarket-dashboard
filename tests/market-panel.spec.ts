import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { mockLiveFeeds } from "./feeds";

const now = Date.UTC(2026, 6, 18, 12) / 1000;

type Quotes = { bid: number | null; ask: number | null };

async function setupMarkets(page: Page, quotes?: Quotes & { token?: string }) {
  await page.route("https://**/*", (route) => route.abort());
  await mockLiveFeeds(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  const base = {
    ...demo.markets[0],
    event: "test-series",
    token: null,
    outcomes: ["North", "South"],
    volume: 500000,
    change24h: 0.02,
  };
  await page.route("**/api/markets", (route) =>
    route.fulfill({
      json: {
        source: "live",
        timestamp: now,
        markets: [
          {
            ...base,
            ...quotes,
            id: "901",
            question: "First round",
            probability: 0.6,
          },
          {
            ...base,
            id: "902",
            question: "Second round",
            probability: 0.7,
            change24h: 0.01,
          },
        ],
      },
    }),
  );
  await page.route("**/api/markets/*/history**", (route) =>
    route.fulfill({
      json: route.request().url().includes("/901/")
        ? [
            [now - 7200, 0.3],
            [now - 3600, 0.5],
            [now, 0.6],
          ]
        : [
            [now + 10 * 86400, 0.4],
            [now + 11 * 86400, 0.7],
          ],
    }),
  );
  await page.goto("/");
  await expect(page.locator(".select-market")).toContainText("First round");
}

test("the headline uses the midpoint through 10 cents, then the last trade or the market price", async ({
  page,
}) => {
  let stream!: WebSocketRoute;
  const book = (ask: number) =>
    JSON.stringify({
      event_type: "book",
      bids: [{ price: 0.3, size: 100 }],
      asks: [{ price: ask, size: 100 }],
    });
  await page.routeWebSocket(/\/ws\/market/, (socket) => {
    socket.onMessage((message) => {
      if (message === "PING") return socket.send("PONG");
      stream = socket;
      socket.send(book(0.401));
    });
  });
  await setupMarkets(page, { token: "123", bid: 0.58, ask: 0.62 });
  const headline = page.locator(".quote strong");
  await expect(page.locator(".quote-strip")).toContainText("40.1¢");
  await expect(headline).toHaveText("60%");

  stream.send(JSON.stringify({ event_type: "last_trade_price", price: 0.37 }));
  await expect(headline).toHaveText("37%");
  // 0.4 - 0.3 rounds slightly above 0.1 in binary floating point.
  stream.send(book(0.4));
  await expect(headline).toHaveText("35%");
  stream.send(book(0.38));
  await expect(headline).toHaveText("34%");
  stream.send(book(0.401));
  await expect(headline).toHaveText("37%");
  stream.send(JSON.stringify({ event_type: "last_trade_price", price: 0 }));
  await expect(headline).toHaveText("0%");
});

test("comparison cannot displace the market history or change its odds format", async ({
  page,
}) => {
  await setupMarkets(page);
  await page.getByRole("button", { name: "Odds format %" }).click();
  const chart = page.getByRole("slider", { name: /Price history/ });
  await expect(chart).toHaveAttribute("aria-valuetext", /60¢/);
  await expect(chart.locator(".extrema-label").first()).toHaveText("H 60¢");
  await expect(page.locator(".day-range dd")).toContainText("30¢");
  await page.getByRole("button", { name: "Compare markets" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Second round/ })
    .click();
  await expect(page.locator(".comparison")).toContainText("No overlap");
  await expect(chart.locator("path.series")).toHaveCount(1);
  await chart.press("Home");
  await expect(chart).toHaveAttribute("aria-valuetext", /30¢/);
  await page.getByRole("button", { name: "Remove comparison" }).click();
  await page.locator(".select-market").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Second round/ })
    .click();
  await expect(chart).toHaveAttribute("aria-valuetext", /70¢/);
  await expect(page.locator(".comparison")).toHaveCount(0);
});

test("Events labels loaded sums and keeps ordinary market groups neutral", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  const base = {
    ...demo.markets[0],
    token: null,
    volume: 500000,
    volume24h: 30000,
  };
  await page.route("**/api/markets", (route) =>
    route.fulfill({
      json: {
        source: "live",
        timestamp: now,
        markets: [
          {
            ...base,
            id: "201",
            event: "election",
            probability: 0.6,
            negRisk: true,
          },
          {
            ...base,
            id: "202",
            event: "election",
            probability: 0.25,
            negRisk: true,
          },
          {
            ...base,
            id: "203",
            event: "separate-events",
            probability: 0.7,
            negRisk: true,
          },
          { ...base, id: "204", event: "separate-events", probability: 0.65 },
        ],
      },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Events", exact: true }).click();
  const rail = page.locator(".movers");
  const election = rail.getByRole("button", { name: /Election/ });
  await expect(election).toContainText("Σ 85%");
  await expect(election).toContainText("Loaded only");
  await expect(election.locator(".up, .down")).toHaveCount(0);
  await expect(rail).not.toContainText(/Balanced|\bpp\b/);
  const ordinary = rail.getByRole("button", { name: /Separate Events/ });
  await expect(ordinary).toContainText("2 markets");
  await expect(ordinary).toContainText("$60K");
  await expect(ordinary).not.toContainText("Σ");
});

test("step depth follows the displayed liquidity and sell impact has the right sign", async ({
  page,
}) => {
  await setupMarkets(page);
  await page.route("**/api/markets/*/book", (route) =>
    route.fulfill({
      json: {
        bids: [
          [0.5, 1000],
          [0.4, 1000],
        ],
        asks: [
          [0.6, 1000],
          [0.7, 1000],
        ],
        timestamp: now,
        timestampMs: now * 1000,
      },
    }),
  );
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog", { name: "Market details" });
  const chart = dialog.locator(".depth-chart svg");
  await expect(chart).toBeVisible();
  const area = await chart.boundingBox();
  await chart.hover({ position: { x: area!.width * 0.12, y: 45 } });
  await expect(dialog.locator(".depth-caption")).toContainText("Bid 50¢");
  await expect(dialog.locator(".depth-caption")).toContainText(
    "Cumulative $500",
  );
  const budget = dialog.getByLabel("Simulated order size in USD");
  await budget.fill("600");
  await expect(dialog.locator(".sim-readout")).toContainText("1,000");
  await dialog.getByRole("button", { name: "Sell North" }).click();
  const quantity = dialog.getByLabel("Simulated order size in shares");
  await quantity.fill("2000");
  await expect(dialog.locator(".sim-readout")).toContainText("−5¢");
  await expect(dialog.locator(".sim-readout")).toContainText("$900");
  await expect(dialog.locator(".sim-warn")).toHaveCount(0);
  await quantity.fill("900");
  await expect(dialog.locator(".sim-readout dd").last()).toHaveText("$450.00");
  await expect(dialog.locator(".sim-presets")).not.toContainText("$");
  await dialog
    .getByRole("button", { name: "2,500 shares", exact: true })
    .click();
  await expect(quantity).toHaveValue("2500");
  await expect(dialog.locator(".sim-warn")).toContainText("500 shares");
  await expect(dialog.locator(".sim-warn")).not.toContainText("$");
  await expect(dialog.locator(".sim-readout dd").last()).toHaveText("$900.00");
  for (const invalid of ["9", "1000001"]) {
    await quantity.fill(invalid);
    await expect(quantity).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.locator(".sim-box")).toContainText(
      "10 to 1,000,000 shares",
    );
    await expect(dialog.locator(".sim-readout")).toHaveCount(0);
  }
  await dialog.getByRole("button", { name: "Buy North" }).click();
  await expect(budget).toHaveValue("600");
  await expect(dialog.locator(".sim-presets")).toContainText("$");
});

test("related contracts open at the top and the active detail tab is reachable on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 560 });
  await setupMarkets(page);
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog", { name: "Market details" });
  const order = dialog.getByRole("button", { name: "Order book", exact: true });
  await order.press("End");
  const related = dialog.getByRole("button", { name: "Related", exact: true });
  await expect(related).toHaveAttribute("aria-pressed", "true");
  await expect(related).toBeInViewport({ ratio: 0.99 });
  await dialog.getByRole("button", { name: /Second round/ }).click();
  await expect(
    dialog.getByRole("heading", { name: "Second round" }),
  ).toBeInViewport();
  await expect(order).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/#902$/);
});

async function openCalculator(page: Page, quotes: Quotes & { token?: string }) {
  await setupMarkets(page, quotes);
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Calculator", exact: true }).click();
  const fair = dialog.getByRole("slider", { name: /fair probability/ });
  await expect(fair).toHaveValue("60");
  return { dialog, fair };
}

test("the calculator starts at the market and maps both outcome names to the right price", async ({
  page,
}) => {
  const { dialog, fair } = await openCalculator(page, { bid: 0.6, ask: 0.6 });
  await expect(
    dialog.getByText("Set your own probability to see a signal"),
  ).toBeVisible();
  await fair.press("ArrowRight");
  await fair.press("ArrowLeft");
  await expect(dialog.locator(".calc-summary")).toContainText("Pass");
  await fair.press("Home");
  await expect(dialog.locator(".calc-summary")).toContainText("Buy South");
  await expect(dialog.locator(".calc-summary")).toContainText("40%");
  await fair.press("End");
  await expect(dialog.locator(".calc-summary")).toContainText("Buy North");
  await expect(dialog.locator(".calc-summary")).toContainText("60%");
});

test("the calculator names the source and age of the prices it uses", async ({
  page,
}) => {
  let stream!: WebSocketRoute;
  await page.routeWebSocket(/\/ws\/market/, (socket) =>
    socket.onMessage((message) => {
      if (message === "PING") return socket.send("PONG");
      stream = socket;
    }),
  );
  const { dialog, fair } = await openCalculator(page, {
    bid: 0.51,
    ask: 0.62,
    token: "123",
  });
  await fair.press("End");
  const source = dialog.locator(".calc-source");
  await expect(source).toContainText("Bid 51¢ · Ask 62¢ · Snapshot");
  await expect(source).toContainText("These prices may be out of date");
  stream.send(
    JSON.stringify({
      event_type: "book",
      timestamp: String(Date.now()),
      bids: [{ price: 0.55, size: 100 }],
      asks: [{ price: 0.7, size: 100 }],
    }),
  );
  // Too wide for a midpoint, so the headline stays on the snapshot.
  await expect(source).toHaveText(
    "Bid 55¢ · Ask 70¢ · Live order book · just now",
  );
  await expect(dialog.locator(".quote-line, .quote").first()).toContainText(
    "60%",
  );
});

test("a fresh snapshot in the calculator carries no warning", async ({
  page,
}) => {
  await page.clock.setFixedTime((now + 60) * 1000);
  const { dialog, fair } = await openCalculator(page, { bid: 0.51, ask: 0.62 });
  await fair.press("End");
  await expect(dialog.locator(".calc-source")).toHaveText(
    "Bid 51¢ · Ask 62¢ · Snapshot · 1m ago",
  );
});

test("a reload restores both markets of an embedded comparison", async ({
  page,
}) => {
  await setupMarkets(page);
  const main = page.locator(".select-market");
  await main.click();
  await page.locator(".picker-list").getByText("Second round").click();
  await page.getByRole("button", { name: "Compare markets" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /First round/ })
    .click();
  await expect(page).toHaveURL(/\?market=902&compare=901$/);
  await page.reload();
  await expect(main).toContainText("Second round");
  await expect(page.locator(".comparison")).toContainText("First round");
  await expect(page).toHaveURL(/\?market=902&compare=901$/);
});

test("the calculator uses the spread for both entry prices", async ({
  page,
}) => {
  const { dialog, fair } = await openCalculator(page, { bid: 0.51, ask: 0.62 });
  const summary = dialog.locator(".calc-summary");
  await fair.press("ArrowRight");
  await fair.press("ArrowLeft");
  await expect(summary).toContainText("Pass");
  await fair.press("Home");
  await expect(summary).toContainText("Buy South");
  await expect(summary).toContainText("49¢ (49%)");
  await fair.press("End");
  await expect(summary).toContainText("Buy North");
  await expect(summary).toContainText("62¢ (62%)");
});

test("Kelly waits for an explicit probability and resets when the market changes", async ({
  page,
}) => {
  const { dialog, fair } = await openCalculator(page, { bid: 0.48, ask: 0.5 });
  const prompt = dialog.getByText("Set your own probability to see a signal");
  const summary = dialog.locator(".calc-summary");
  const allocations = dialog.getByRole("region", { name: "Kelly allocations" });
  await expect(prompt).toBeVisible();
  await dialog.getByLabel("Bankroll (USD)").fill("2000");
  await expect(summary).toHaveCount(0);
  await expect(allocations).toHaveCount(0);
  await fair.fill("65");
  await expect(prompt).toHaveCount(0);
  await expect(summary.locator("dd")).toHaveText([
    "Buy North",
    "50¢ (50%)",
    "+15 pp",
    "+30%",
  ]);
  await expect(allocations).toContainText("$600.00");
  await page.evaluate(() => {
    location.hash = "902";
  });
  await expect(
    dialog.getByRole("heading", { name: "Second round" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Calculator", exact: true }).click();
  await expect(fair).toHaveValue("70");
  await expect(prompt).toBeVisible();
  await expect(summary).toHaveCount(0);
  await expect(allocations).toHaveCount(0);
});

test("the calculator reports unavailable for both outcomes without quotes", async ({
  page,
}) => {
  const { dialog, fair } = await openCalculator(page, { bid: null, ask: null });
  await fair.press("ArrowRight");
  await expect(
    dialog.getByText(
      "Calculation unavailable for both outcomes. No valid bid or ask.",
    ),
  ).toBeVisible();
  const values = dialog.locator(".calc-summary dd");
  await expect(values).toHaveText(["Unavailable", "—", "—", "—"]);
  for (const key of ["Home", "End"]) {
    await fair.press(key);
    await expect(values).toHaveText(["Unavailable", "—", "—", "—"]);
  }
});

test("editing an alert in one tab updates the other without firing on an unchanged quote", async ({
  page,
  context,
}) => {
  await setupMarkets(page);
  const second = await context.newPage();
  await setupMarkets(second);
  await page.getByRole("button", { name: "Set price alert" }).click();
  const input = page.getByLabel("Target probability");
  await input.fill("60");
  await page.getByRole("button", { name: "Save alert" }).click();
  await expect(input).toBeVisible();
  expect(
    await input.evaluate(
      (field: HTMLInputElement) => field.validity.customError,
    ),
  ).toBe(true);
  await input.fill("65");
  await page.getByRole("button", { name: "Save alert" }).click();
  await second.getByRole("button", { name: "Edit alert" }).click();
  await expect(second.getByLabel("Target probability")).toHaveValue("65");
  await second.getByRole("button", { name: "Delete alert" }).click();
  await expect(
    page.getByRole("button", { name: "Set price alert" }),
  ).toBeVisible();
  await expect(page.locator(".alert-toast")).toHaveCount(0);
  await second.close();
});

test("Trades weights both sides of both outcomes by dollars and excludes unknown outcomes from direction", async ({
  page,
}) => {
  await setupMarkets(page);
  await page.route("**/api/markets/*/trades", (route) =>
    route.fulfill({
      json: [
        { timestamp: now, side: "BUY", outcome: "North", price: 0.6, size: 20 },
        {
          timestamp: now,
          side: "SELL",
          outcome: "South",
          price: 0.5,
          size: 100,
        },
        {
          timestamp: now,
          side: "BUY",
          outcome: "South",
          price: 0.25,
          size: 52,
        },
        {
          timestamp: now,
          side: "SELL",
          outcome: "North",
          price: 0.5,
          size: 50,
        },
        {
          timestamp: now,
          side: "BUY",
          outcome: "Unknown",
          price: 0.2,
          size: 500,
        },
      ],
    }),
  );
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Trades", exact: true }).click();
  // North gets $12 + $50, South gets $13 + $25. The other $100 stays in the tape.
  await expect(
    dialog.getByText("62% toward North", { exact: true }),
  ).toBeVisible();
  await expect(dialog.locator(".split-buy")).toHaveAttribute(
    "style",
    /width: 62%/,
  );
  await expect(dialog.locator(".imbalance")).toContainText("5 fills · $200");
  await expect(dialog.getByRole("cell", { name: "Unknown" })).toBeVisible();
});

test("Trades hides the direction when every outcome is unknown", async ({
  page,
}) => {
  await setupMarkets(page);
  await page.route("**/api/markets/*/trades", (route) =>
    route.fulfill({
      json: [
        {
          timestamp: now,
          side: "SELL",
          outcome: "Other",
          price: 0.4,
          size: 50,
        },
      ],
    }),
  );
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Trades", exact: true }).click();
  await expect(dialog.locator(".imbalance")).toHaveText("1 fill · $20");
  await expect(dialog.locator(".split-bar")).toHaveCount(0);
});

test("zero-notional trades do not invent a 50 percent buy share", async ({
  page,
}) => {
  await setupMarkets(page);
  await page.route("**/api/markets/*/trades", (route) =>
    route.fulfill({
      json: [
        { timestamp: now, price: 0, size: 200, side: "SELL", outcome: "South" },
      ],
    }),
  );
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Trades", exact: true }).click();
  await expect(dialog.locator(".imbalance")).toHaveText("1 fill · $0");
  await expect(dialog.locator(".split-bar")).toHaveCount(0);
});

test("saving the same alert target rearms a hit but preserves pending alerts", async ({
  page,
}) => {
  const rule = {
    id: "901",
    question: "First round",
    outcome: "North",
    threshold: 0.55,
    above: true,
  };
  const pending = {
    ...rule,
    id: "902",
    question: "Second round",
    threshold: 0.8,
  };
  await page.addInitScript(
    (rules) => {
      localStorage.setItem("bckfv.rules.v1", JSON.stringify(rules));
    },
    [pending, { ...rule, hit: Date.now(), hitPrice: 0.56, seen: true }],
  );
  await setupMarkets(page);
  const save = async (target: string) => {
    await page.getByRole("button", { name: "Edit alert" }).click();
    await expect(page.getByLabel("Target probability")).toHaveValue(target);
    await page.getByRole("button", { name: "Save alert" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    return page.evaluate(() =>
      JSON.parse(localStorage.getItem("bckfv.rules.v1")!),
    );
  };
  const saved = await save("55");
  expect(saved).toMatchObject([{ ...rule, above: false }, pending]);
  // toMatchObject ignores extra fields, so the cleared ones are checked by name.
  expect(saved[0].hit).toBeUndefined();
  expect(saved[0].hitPrice).toBeUndefined();
  expect(saved[0].seen).toBeUndefined();
  await page.locator(".select-market").click();
  await page.locator(".picker-list").getByText("Second round").click();
  expect(await save("80")).toEqual(saved);
  await expect(page.locator(".alert-toast")).toHaveCount(0);
});

test("headline flashes only for a change in the displayed price and follows its direction", async ({
  page,
}) => {
  await page.clock.install();
  let stream!: WebSocketRoute;
  const book = (bid: number, ask: number) =>
    JSON.stringify({
      event_type: "book",
      bids: [{ price: bid, size: 10 }],
      asks: [{ price: ask, size: 10 }],
    });
  await page.routeWebSocket(/\/ws\/market/, (socket) => {
    socket.onMessage((message) => {
      if (message === "PING") return socket.send("PONG");
      stream = socket;
      socket.send(book(0.3, 0.4));
    });
  });
  await setupMarkets(page, { token: "123", bid: 0.58, ask: 0.62 });
  const price = page.locator(".quote strong");
  await expect(price).toHaveText("35%");
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 2000));
  const quotes = page.locator(".quote-strip dd");
  const trade = (price: number) =>
    stream.send(JSON.stringify({ event_type: "last_trade_price", price }));
  const updateBook = async (bid: number, ask: number) => {
    stream.send(book(bid, ask));
    await expect
      .poll(async () => {
        await page.clock.runFor(220);
        return quotes.first().textContent();
      })
      .toBe(Number((bid * 100).toFixed(2)) + "¢");
  };
  trade(0.7);
  await updateBook(0.31, 0.39);
  await expect(price).toHaveText("35%");
  expect(await price.getAttribute("class")).not.toMatch(/flash-/);
  await expect(quotes.nth(0)).toHaveClass(/flash-up/);
  await expect(quotes.nth(1)).toHaveClass(/flash-down/);
  trade(0.72);
  await updateBook(0.32, 0.4);
  await expect(price).toHaveText("36%");
  await expect(price).toHaveClass(/flash-up/);
  await page.clock.runFor(450);
  await expect(price).not.toHaveClass(/flash-/);
  await updateBook(0.2, 0.5);
  await expect(price).toHaveText("72%");
  await expect(price).toHaveClass(/flash-up/);
  await page.clock.runFor(450);
  await updateBook(0.21, 0.6);
  expect(await price.getAttribute("class")).not.toMatch(/flash-/);
  await page.clock.runFor(220);
  trade(0.65);
  await expect(price).toHaveText("65%");
  await expect(price).toHaveClass(/flash-down/);
  await page.clock.runFor(450);
  trade(0.6501);
  await expect(price).toHaveAttribute("title", /65\.01%/);
  await expect(price).toHaveText("65%");
  expect(await price.getAttribute("class")).not.toMatch(/flash-/);
});

test("a refresh that filters out the main market keeps the linked comparison", async ({
  page,
}) => {
  await setupMarkets(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  let probability = 0.5;
  await page.route("**/api/markets", (route) =>
    route.fulfill({
      json: {
        source: "live",
        timestamp: now,
        markets: ["First", "Second", "Third"].map((name, i) => ({
          ...demo.markets[0],
          id: String(901 + i),
          question: name + " round",
          token: null,
          volume: 500000,
          change24h: 0.02 / (i + 1),
          probability: i === 1 ? probability : 0.5,
        })),
      },
    }),
  );
  await page.goto("/?market=902&compare=903");
  const main = page.locator(".select-market");
  await expect(main).toContainText("Second round");
  probability = 0.01;
  await page.getByRole("button", { name: "Refresh data" }).click();
  await expect(page.locator(".quote strong")).toHaveText("1%");
  await expect(main).toContainText("Second round");
  await expect(page.locator(".comparison")).toContainText("Third round");
  await expect(page).toHaveURL(/\?market=902&compare=903$/);
  // The filters still decide what the table lists.
  await expect(page.locator(".markets tbody tr")).toHaveCount(2);

  await page.getByLabel("Search markets").fill("no such market");
  await expect(page.getByText("No matches")).toBeVisible();
  await expect(main).toContainText("Second round");
});
