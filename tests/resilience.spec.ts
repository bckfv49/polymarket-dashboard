import { expect, test } from "@playwright/test";
import { mockLiveFeeds } from "./feeds";

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("Flow and Traders load independently of a stalled market list", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/markets", async (route) => {
    await gate;
    await route.fulfill({ status: 502 });
  });
  try {
    await page.goto("/?tab=traders");
    await expect(
      page.getByRole("button", { name: "Inspect SharpFlow" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Flow", exact: true }).click();
    await expect(page.getByText("SharpFlow")).toBeVisible();
  } finally {
    release();
  }
  await expect(page.locator(".feed")).toContainText("Offline");
  await page.getByText("SharpFlow").click();
  await expect(page.getByText("Fees & Rewards")).toBeVisible();
});

test("a market feed fallback does not turn off available live trader data", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  await page.route("**/api/markets", (route) => route.fulfill({ json: demo }));
  await page.goto("/?tab=traders");
  await expect(page.locator(".feed")).toContainText("Sample");
  await expect(
    page.getByRole("button", { name: "Inspect SharpFlow" }),
  ).toBeVisible();
  await page.goto("/?sample=1&tab=traders");
  await expect(
    page.getByText("Trader profiles unavailable in sample mode"),
  ).toBeVisible();
});

test("watchlist separates missing markets from temporary outages and retries safely", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.addInitScript(() =>
    localStorage.setItem("watchlist", JSON.stringify(["990001", "990002"])),
  );
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  let outage = true;
  await page.route("**/api/markets/990001", (route) =>
    route.fulfill({ status: 404 }),
  );
  await page.route("**/api/markets/990002", (route) =>
    route.fulfill(
      outage ? { status: 502 } : { json: { ...demo.markets[0], id: "990002" } },
    ),
  );
  await page.goto("/?tab=watchlist");
  await expect(
    page.getByRole("button", { name: "Retry saved markets" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Remove unavailable" }).click();
  expect(await page.evaluate(() => localStorage.getItem("watchlist"))).toBe(
    '["990002"]',
  );
  outage = false;
  await page.getByRole("button", { name: "Retry saved markets" }).click();
  await expect(page.locator(".markets .row-title")).toHaveCount(1);
  await expect(page.getByText("No matches")).toHaveCount(0);
});

test("a temporarily unavailable market link can be retried without losing the URL", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  await page.route("**/api/markets/990002", (route) =>
    route.fulfill({ json: { ...demo.markets[0], id: "990002" } }),
  );
  await page.route(
    "**/api/markets/990002",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await page.goto("/#990002");
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Retry market" })
    .click({ timeout: 4000 });
  await expect(dialog.locator("h2").first()).toHaveText(
    demo.markets[0].question,
  );
  await expect(page).toHaveURL(/#990002$/);
});

test("phone users can switch odds and open commands without a hardware keyboard", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/?tab=traders");
  await expect(page.locator(".traders-table")).toBeVisible();
  await expect(page.locator(".stats.ledger > div:visible")).toHaveCount(4);
  await expect(page.locator(".cmd-btn")).toBeVisible();
  await page.locator(".cmd-btn").click();
  await page.getByRole("option", { name: /Switch odds format/ }).click();
  expect(await page.evaluate(() => localStorage.getItem("bckfv.odds"))).toBe(
    "cents",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test("the palette keeps the selected command when trader matches arrive late", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/markets/profiles/search**", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.goto("/");
  await page.locator(".cmd-btn").click();
  const field = page.getByLabel("Command palette search");
  await field.fill("screen");
  await field.press("ArrowDown");
  const chosen = page
    .getByRole("dialog")
    .getByRole("option", { selected: true });
  await expect(chosen).toContainText("Volume surge");
  release();
  await expect(page.getByRole("option", { name: /SharpFlow/ })).toBeVisible();
  await expect(chosen).toContainText("Volume surge");
});

test("only the foreground market panel streams live quotes", async ({
  page,
}) => {
  await mockLiveFeeds(page, 0, {}, true);
  const connections = new Set();
  await page.routeWebSocket(/\/ws\/market/, (socket) => {
    connections.add(socket);
    socket.onClose(() => {
      connections.delete(socket);
    });
    socket.onMessage((message) => {
      if (message === "PING") return socket.send("PONG");
      socket.send(
        JSON.stringify({ event_type: "last_trade_price", price: 0.4 }),
      );
    });
  });
  await page.goto("/");
  await expect(page.locator(".ws-pill")).toBeVisible();
  await page.getByRole("button", { name: "Market details" }).click();
  await expect(page.locator("dialog .ws-pill")).toBeVisible();
  await expect.poll(() => connections.size).toBe(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".market-panel.panel .ws-pill")).toBeVisible();
  await expect.poll(() => connections.size).toBe(1);
});

test("the saved dark theme is applied even before the app bundle loads", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("theme", "dark"));
  await page.route("**/assets/*.js", (route) => route.abort());
  await page.goto("/?sample=1");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("meta[name=theme-color]")).toHaveAttribute(
    "content",
    "#0e131b",
  );
});

test("fast typing sends one trader lookup and Enter still opens the profile", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  const terms: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname.endsWith("/profiles/search"))
      terms.push(url.searchParams.get("q")!);
  });
  await page.goto("/?tab=traders");
  const input = page.getByLabel("Search trader by username or 0x wallet");
  await input.pressSequentially("SharpFlow");
  await input.press("Enter");
  await expect(page.getByText("Fees & Rewards")).toBeVisible();
  expect(terms).toEqual(["SharpFlow"]);
});

test("long outcomes and large holder positions fit the narrow market dialog", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  const outcome = "NorthwesternConferenceChampionshipWinner";
  await page.route("**/api/markets", (route) =>
    route.fulfill({
      json: {
        ...demo,
        source: "live",
        markets: [
          {
            ...demo.markets[0],
            token: null,
            volume: 500000,
            probability: 0.6,
            outcomes: [outcome, "Second team"],
          },
        ],
      },
    }),
  );
  await page.route("**/api/markets/*/holders", (route) =>
    route.fulfill({
      json: {
        yes: [
          { name: outcome, wallet: "0x" + "7".repeat(40), amount: 24000000 },
        ],
        no: [],
        openInterest: 12000000,
      },
    }),
  );
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".sim-controls")).toBeVisible();
  for (const tab of ["Order book", "Holders", "Calculator"]) {
    await dialog.getByRole("button", { name: tab, exact: true }).click();
    if (tab === "Holders")
      await expect(dialog.locator(".holder-btn")).toBeVisible();
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      tab,
    ).toBeLessThanOrEqual(1);
  }
});

test("background refresh failures preserve loaded flow and neutral states stay uncolored", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.route("**/api/markets/leaderboard**", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/?tab=traders");
  const kpi = page
    .getByLabel("Leaderboard summary")
    .locator("dd")
    .filter({ hasText: "—" });
  await expect(kpi).toHaveCount(3);
  for (const el of await kpi.all()) {
    await expect(el).not.toHaveClass(/\b(up|down)\b/);
  }

  await page.locator("nav").getByRole("button", { name: "Flow" }).click();
  await expect(page.getByText("SharpFlow")).toBeVisible();
  await page.route("**/api/markets/flow**", (route) =>
    route.fulfill({ status: 502 }),
  );
  await page.getByRole("button", { name: "Refresh flow" }).click();
  await expect(page.getByText("Showing last available trades.")).toBeVisible();
  await expect(page.getByText("SharpFlow")).toBeVisible();

  await page.locator("nav").getByRole("button", { name: "Markets" }).click();
  await page.getByRole("button", { name: "Market details" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Calculator", exact: true }).click();
  await dialog
    .getByRole("slider", { name: /fair probability/ })
    .press("ArrowRight");
  const evCell = dialog
    .locator(".compact-table tbody tr")
    .first()
    .locator("td")
    .nth(3);
  await expect(evCell).toHaveText("$0.00");
  await expect(evCell).not.toHaveClass(/\bup\b/);
});

test("wallet dossier tabs support arrow-key navigation", async ({ page }) => {
  await mockLiveFeeds(page);
  await page.goto("/?tab=traders");
  await page.getByRole("button", { name: "Inspect SharpFlow" }).click();
  const dialog = page.getByRole("dialog", { name: "Wallet positions" });
  const overview = dialog.getByRole("button", {
    name: "Overview",
    exact: true,
  });
  await expect(overview).toHaveAttribute("aria-pressed", "true");
  await overview.focus();
  await overview.press("ArrowRight");
  await expect(
    dialog.getByRole("button", { name: "Fees & Rewards", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await dialog
    .getByRole("button", { name: "Fees & Rewards", exact: true })
    .press("End");
  await expect(dialog.getByRole("button", { name: /^Closed/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
