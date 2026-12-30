import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { mockLiveFeeds } from "./feeds";

const sharp = "0x3333333333333333333333333333333333333333";
const condition = "0x" + "ab".repeat(32);

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
  await page.emulateMedia({ reducedMotion: "reduce" });
});

async function sampleMarkets(page: Page) {
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  return demo.markets as { id: string; question: string; event: string }[];
}

const wallets = (page: Page) =>
  page.getByRole("dialog", { name: "Wallet positions" });
const details = (page: Page) =>
  page.getByRole("dialog", { name: "Market details" });

test("Back closes a profile first and then the market below it", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.goto("/");
  await page.locator(".row-title").first().click();
  await details(page)
    .getByRole("button", { name: "Holders", exact: true })
    .click();
  await details(page).locator(".holder-btn").first().click();
  await expect(wallets(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`wallet=${sharp}#\\d+$`));

  await page.goBack();
  await expect(wallets(page)).toHaveCount(0);
  await expect(details(page)).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goForward();
  await page.goForward();
  await expect(wallets(page)).toBeVisible();

  // The close button walks the same history instead of adding entries.
  await page.keyboard.press("Escape");
  await expect(wallets(page)).toHaveCount(0);
  await expect(details(page)).toBeVisible();
});

test("a shared profile link opens over Traders and closes in place", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.goto(
    `/?tab=traders&wallet=${sharp.toUpperCase().replace("X", "x")}`,
  );
  await expect(wallets(page).locator("h2")).toHaveText("SharpFlow");
  await page.keyboard.press("Escape");
  await expect(wallets(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\?tab=traders$/);

  await page.getByRole("button", { name: "Inspect SharpFlow" }).click();
  await expect(wallets(page)).toBeVisible();
  await page.goBack();
  await expect(page.locator("nav [aria-current]")).toHaveText("Traders");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/?tab=traders&wallet=0x12");
  await expect(
    page.getByRole("button", { name: "Inspect SharpFlow" }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a comparison link restores both markets and the period", async ({
  page,
}) => {
  const [first, second] = await sampleMarkets(page);
  await page.goto(`/?sample=1&compare=${second.id}&range=30D#${first.id}`);
  const dialog = details(page);
  await expect(dialog.locator(".comparison")).toContainText(second.question);
  await expect(
    dialog.getByRole("button", { name: "30D", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator(".comparison-note")).toContainText(
    /Difference [+−]?[\d.]+ pp on/,
  );
  await dialog.getByRole("button", { name: "24H", exact: true }).click();
  await expect(page).toHaveURL(/range=24H/);
  await dialog.getByRole("button", { name: "Remove comparison" }).click();
  await expect(page).not.toHaveURL(/compare=/);
});

test("a related market keeps the selected period", async ({ page }) => {
  await mockLiveFeeds(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  const rows = demo.markets
    .slice(0, 2)
    .map((m: object) => ({ ...m, event: "same", token: null }));
  await page.route("**/api/markets", (route) =>
    route.fulfill({ json: { ...demo, source: "live", markets: rows } }),
  );
  await page.goto(`/#${rows[0].id}`);
  const dialog = details(page);
  await dialog.getByRole("button", { name: "30D", exact: true }).click();
  await dialog.getByRole("button", { name: "Related", exact: true }).click();
  await dialog.locator(".picker-list button").first().click();
  await expect(page).toHaveURL(new RegExp(`range=30D#${rows[1].id}$`));
  await expect(
    dialog.getByRole("button", { name: "30D", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("changing the category keeps the comparison", async ({ page }) => {
  await page.goto("/?sample=1");
  await page.getByRole("button", { name: "Compare markets" }).click();
  const option = page.getByRole("dialog").locator(".picker-list button");
  const name = await option.first().locator("span:not(.thumb)").innerText();
  await option.first().click();
  await expect(page.locator(".comparison")).toContainText(name);
  const categories = page.getByRole("group", { name: "Market category" });
  for (const button of await categories.getByRole("button").all()) {
    await button.click();
    const focused = await page.locator(".select-market").innerText();
    if (focused !== name)
      await expect(page.locator(".comparison")).toContainText(name);
  }
});

test("order, page size and search survive tab switches and a reload", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  await page.getByRole("button", { name: "Liquidity", exact: true }).click();
  await page.getByLabel("Rows").selectOption("30");
  await page.getByLabel("Search markets").fill("will");
  const table = page.locator(".markets");
  const header = table.locator("th", { hasText: "Liquidity" });
  const first = await table.locator(".row-title").first().innerText();
  await page.getByRole("button", { name: "Flow", exact: true }).click();
  await expect(page).toHaveURL(/\?sample=1&tab=flow$/);
  await page.getByRole("button", { name: "Markets", exact: true }).click();
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    await expect(page.getByLabel("Rows")).toHaveValue("30");
    await expect(page.getByLabel("Search markets")).toHaveValue("will");
    expect(await table.locator(".row-title").first().innerText()).toBe(first);
  }
  await page.goBack();
  await expect(page.locator("nav [aria-current]")).toHaveText("Flow");
  await page.goBack();
  await expect(page.getByLabel("Search markets")).toHaveValue("will");
  await expect(header).toHaveAttribute("aria-sort", "descending");
});

test("a market link opens even when the overview is down", async ({ page }) => {
  await mockLiveFeeds(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  await page.route("**/api/markets", (route) => route.fulfill({ status: 502 }));
  await page.route("**/api/markets/990002", (route) =>
    route.fulfill({
      json: { ...demo.markets[0], id: "990002", token: null, asOf: 1 },
    }),
  );
  await page.goto("/#990002");
  await expect(details(page).locator("h2").first()).toHaveText(
    demo.markets[0].question,
  );
  await expect(details(page).locator(".quote-age")).toContainText(
    /Snapshot · .* ago · Not updating/,
  );
});

test("Flow and wallet positions open an unloaded market in the terminal", async ({
  page,
}) => {
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  await mockLiveFeeds(page, 0, {
    openPositions: [
      {
        title: "Position outside the overview",
        outcome: "Yes",
        eventSlug: "outside",
        conditionId: condition,
        icon: "",
        size: 100,
        avgPrice: 0.4,
        currentPrice: 0.55,
        cost: 40,
        value: 55,
        pnl: 15,
        pnlPct: 37.5,
        realizedPnl: 0,
        status: "OPEN",
      },
    ],
  });
  let lookups = 0;
  let status = 503;
  await page.route("**/api/markets/condition/*", (route) => {
    lookups++;
    return route.fulfill(
      status === 200
        ? { json: { ...demo.markets[0], id: "990003", token: null } }
        : { status },
    );
  });
  await page.goto(`/?tab=traders&wallet=${sharp}`);
  const dialog = wallets(page);
  await dialog.getByRole("button", { name: /^Open/ }).click();
  await expect(dialog.getByText("40¢")).toHaveCount(0);
  const link = dialog.getByRole("button", {
    name: "Position outside the overview",
  });
  await expect(
    dialog.getByRole("link", { name: /^Open on Polymarket/ }),
  ).toHaveAttribute("href", "https://polymarket.com/event/outside");

  await link.click();
  await expect(dialog.locator(".market-link")).toContainText("Try again");
  status = 404;
  await link.click();
  await expect(dialog.locator(".market-link")).toContainText("not listed");
  status = 200;
  await link.click();
  await expect(details(page).locator("h2").first()).toHaveText(
    demo.markets[0].question,
  );
  await expect(page).toHaveURL(/\?tab=traders#990003$/);
  expect(lookups).toBe(3);

  await page.goBack();
  await expect(link).toBeVisible();
  await expect(details(page)).toHaveCount(0);
});

test("wallet positions follow the selected odds format", async ({ page }) => {
  await mockLiveFeeds(page);
  await page.addInitScript(() => localStorage.setItem("bckfv.odds", "cents"));
  await page.goto(`/?tab=traders&wallet=${sharp}`);
  await wallets(page).getByRole("button", { name: /^Open/ }).click();
  await expect(wallets(page).locator(".compact-table")).toContainText("40¢");
});

test("tracked wallets reach the watchlist, Flow and other tabs", async ({
  page,
  context,
}) => {
  await mockLiveFeeds(page);
  await page.goto(`/?tab=flow&wallet=${sharp}`);
  await wallets(page).getByRole("button", { name: "Track SharpFlow" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".flow-table tbody tr")).toHaveCount(1);
  let requests = 0;
  page.on("request", (r) => {
    if (r.url().includes("/flow")) requests++;
  });
  await page.getByRole("button", { name: "Tracked", exact: true }).click();
  await expect(page.locator(".flow-table tbody tr")).toHaveCount(1);
  expect(requests).toBe(0);

  const other = await context.newPage();
  await other.route("https://**/*", (route) => route.abort());
  await mockLiveFeeds(other);
  await other.goto("/?tab=watchlist&view=wallets");
  const saved = other.locator(".tracked-list li");
  await expect(saved).toHaveText(/SharpFlow/);
  await saved.getByRole("button", { name: "SharpFlow" }).first().click();
  await expect(wallets(other)).toBeVisible();
  await other.keyboard.press("Escape");
  await saved.getByRole("button", { name: "Stop tracking SharpFlow" }).click();
  await expect(other.getByText("No tracked wallets yet")).toBeVisible();
  await expect(
    page.getByText("No recent trades from tracked wallets"),
  ).toBeVisible();
});

test("a full tracked list refuses another wallet and keeps the ones it has", async ({
  page,
}) => {
  const list = Array.from({ length: 200 }, (_, i) => ({
    wallet: "0x" + (i + 1).toString(16).padStart(40, "0"),
    name: "Desk " + i,
  }));
  await page.addInitScript((rows) => {
    localStorage.getItem("bckfv.trackedWallets.v1") ??
      localStorage.setItem("bckfv.trackedWallets.v1", JSON.stringify(rows));
  }, list);
  const stored = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("bckfv.trackedWallets.v1")!),
    );
  await mockLiveFeeds(page);
  await page.goto(`/?tab=traders&wallet=${sharp}`);
  const track = wallets(page).getByRole("button", { name: "Track SharpFlow" });
  await track.click();
  await expect(
    wallets(page).getByText("All 200 places for tracked wallets are taken"),
  ).toBeVisible();
  await expect(track).toBeVisible();
  expect(await stored()).toEqual(list);

  await page.goto("/?tab=watchlist&view=wallets");
  await expect(page.locator(".tracked-list li")).toHaveCount(200);
  await expect(page.getByText("All 200 places are taken")).toBeVisible();
  await page.getByRole("button", { name: "Stop tracking Desk 199" }).click();
  await expect(page.getByText("All 200 places are taken")).toHaveCount(0);
  await page.goto(`/?tab=traders&wallet=${sharp}`);
  await track.click();
  await expect(
    wallets(page).getByRole("button", { name: "Stop tracking SharpFlow" }),
  ).toBeVisible();
  const rows = await stored();
  expect(rows).toHaveLength(200);
  expect(rows[0].wallet).toBe(sharp);
});

test("tracking a wallet first reads what other tabs have stored", async ({
  page,
}) => {
  const key = "bckfv.trackedWallets.v1";
  const list = Array.from({ length: 200 }, (_, i) => ({
    wallet: "0x" + (i + 1).toString(16).padStart(40, "0"),
    name: "Desk " + i,
  }));
  // Writing from the same page sends no storage event, like an event still on its way.
  const store = (rows: object[]) =>
    page.evaluate(
      ([key, rows]) => localStorage.setItem(key, rows),
      [key, JSON.stringify(rows)],
    );
  const stored = () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), key);
  await mockLiveFeeds(page);
  await page.goto("/");
  await store(list.slice(0, 199));
  await page.goto(`/?tab=traders&wallet=${sharp}`);
  const track = wallets(page).getByRole("button", { name: "Track SharpFlow" });
  await expect(track).toBeVisible();
  await store(list);
  await track.click();
  await expect(
    wallets(page).getByText("All 200 places for tracked wallets are taken"),
  ).toBeVisible();
  await expect(track).toBeVisible();
  expect(await stored()).toEqual(list);

  await store(list.slice(0, 2));
  await track.click();
  const untrack = wallets(page).getByRole("button", {
    name: "Stop tracking SharpFlow",
  });
  await expect(untrack).toBeVisible();
  expect(await stored()).toEqual([
    { wallet: sharp, name: "SharpFlow" },
    ...list.slice(0, 2),
  ]);
  await store([{ wallet: sharp, name: "SharpFlow" }, ...list.slice(0, 3)]);
  await untrack.click();
  await expect(track).toBeVisible();
  expect(await stored()).toEqual(list.slice(0, 3));
  // Another tab tracked the same wallet. A second star must not remove it.
  await store([{ wallet: sharp, name: "SharpFlow" }]);
  await track.click();
  await expect(untrack).toBeVisible();
  expect(await stored()).toHaveLength(1);
});

test("forced colors keep the selected command and trader outlined", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.goto("/?tab=traders");
  await page.locator(".cmd-btn").click();
  const options = page.getByRole("dialog").getByRole("option");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(options.nth(1)).toHaveCSS("outline-style", "solid");
  await expect(options.nth(1)).toHaveCSS("outline-width", "2px");
  await expect(options.first()).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Escape");

  const field = page.getByLabel("Search trader by username or 0x wallet");
  await field.fill("sharp");
  const trader = page.getByRole("option", { name: /SharpFlow/ });
  await expect(trader).toBeVisible();
  await field.press("ArrowDown");
  await expect(trader).toHaveCSS("outline-style", "solid");
});

test("changing the Flow threshold keeps matching trades on screen", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.goto("/?tab=flow");
  await expect(page.locator(".flow-table tbody tr")).toHaveCount(1);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/markets/flow**", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.getByRole("button", { name: "$2.5K+", exact: true }).click();
  await expect(page.locator(".flow-table")).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await expect(page.locator(".flow-table tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: "$10K+", exact: true }).click();
  await expect(page.locator(".flow-table tbody tr")).toHaveCount(0);
  release();
});

test("the palette offers every preset and the full catalog", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  const terms: string[] = [];
  await page.route("**/api/markets/search?**", (route) => {
    terms.push(new URL(route.request().url()).searchParams.get("q")!);
    return route.fulfill({
      json: [{ ...demo.markets[0], id: "990004", question: "Catalog result" }],
    });
  });
  await page.goto("/?tab=flow");
  await page.locator(".cmd-btn").click();
  await page.getByRole("option", { name: /Tight spread/ }).click();
  await expect(page).toHaveURL(/\?preset=tight$/);
  await page.locator(".cmd-btn").click();
  await page.getByRole("option", { name: /Multi-outcome/ }).click();
  await expect(page).toHaveURL(/\?preset=multi$/);

  await page.locator(".cmd-btn").click();
  await page.getByLabel("Command palette search").fill("zzzz rare");
  await page.getByRole("option", { name: /Search all Polymarket/ }).click();
  await page.getByRole("button", { name: /Catalog result/ }).click();
  await expect(page).toHaveURL(/#990004$/);
  expect(terms).toEqual(["zzzz rare"]);
});

test("late trader matches never take over the first command", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/markets/profiles/search**", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.goto("/");
  await page.locator(".cmd-btn").click();
  const field = page.getByLabel("Command palette search");
  await field.fill("landscape");
  const chosen = page
    .getByRole("dialog")
    .getByRole("option", { selected: true });
  const before = await chosen.innerText();
  release();
  await expect(page.getByRole("option", { name: /SharpFlow/ })).toBeVisible();
  expect(await chosen.innerText()).toBe(before);
});

test("the watchlist export dates each row and marks stale quotes", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  const demo = await (
    await page.request.get("/api/markets?sample=true")
  ).json();
  await page.addInitScript(
    (ids) => localStorage.setItem("watchlist", JSON.stringify(ids)),
    [demo.markets[0].id, "990002"],
  );
  const asOf = Date.UTC(2026, 0, 2, 3, 4, 5) / 1000;
  let fail = false;
  await page.route("**/api/markets/990002", (route) =>
    route.fulfill(
      fail
        ? { status: 502 }
        : {
            json: {
              ...demo.markets[1],
              id: "990002",
              question: "Extra",
              token: null,
              asOf,
            },
          },
    ),
  );
  await page.goto("/?tab=watchlist");
  await expect(page.locator(".markets tbody tr")).toHaveCount(2);
  fail = true;
  await page.getByRole("button", { name: "Refresh data" }).click();
  await expect(page.getByText("Could not refresh 1 saved")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  const [head, ...rows] = csv.trim().split("\r\n");
  expect(head).toMatch(/"As of UTC","Quote status"$/);
  expect(rows.find((r) => r.includes("Extra"))).toMatch(
    /"2026-01-02T03:04:05.000Z","stale"$/,
  );
  expect(rows.find((r) => !r.includes("Extra"))).toMatch(/"current"$/);
});
