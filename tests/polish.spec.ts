import {
  expect,
  test,
  type Locator,
  type Page,
  type WebSocketRoute,
} from "@playwright/test";
import { mockLiveFeeds } from "./feeds";
import { settle } from "./settle";

declare const axe: typeof import("axe-core");

const sharp = "0x3333333333333333333333333333333333333333";
const phone = { width: 390, height: 844 };

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
});

const sample = async (page: Page) =>
  (await (await page.request.get("/api/markets?sample=true")).json()).markets;

const overflow = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const right = el.getBoundingClientRect().right;
      return [...el.querySelectorAll("*")].filter(
        (child) => child.getBoundingClientRect().right > right + 1,
      ).length;
    });

test("a busy book repaints at a readable pace and still ends on the last price", async ({
  page,
}) => {
  await mockLiveFeeds(page, 0, {}, true);
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/ws\/market/, (socket) =>
    socket.onMessage((m) => {
      if (m === "PING") return socket.send("PONG");
      sockets.push(socket);
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  await expect.poll(() => sockets.length).toBe(2);
  const stream = sockets[1];
  const levels = (ask: number) => ({
    bids: [{ price: 0.4, size: 100 }],
    asks: [{ price: ask, size: 100 }],
  });
  stream.send(JSON.stringify({ event_type: "book", ...levels(0.9) }));
  const ask = page.locator("dialog .depth td.down").first();
  await expect(ask).toHaveText("90¢");
  await ask.evaluate((el) => {
    const w = window as unknown as { repaints: number };
    w.repaints = 0;
    new MutationObserver(() => w.repaints++).observe(el.closest(".depth")!, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  const started = Date.now();
  for (let i = 0; i < 100; i++) {
    // Whole snapshots and single levels share one budget.
    stream.send(
      JSON.stringify(
        i % 2
          ? { event_type: "book", ...levels(0.89 - i / 1000) }
          : {
              event_type: "price_change",
              price_changes: [
                { price: 0.88 - i / 1000, size: 5 + i, side: "SELL" },
              ],
            },
      ),
    );
    await page.waitForTimeout(15);
  }
  const seconds = (Date.now() - started) / 1000;
  await expect(ask).toHaveText("79.1¢");
  const repaints = await page.evaluate(
    () => (window as unknown as { repaints: number }).repaints,
  );
  expect(repaints).toBeGreaterThan(3);
  expect(repaints).toBeLessThanOrEqual(Math.ceil(seconds * 5) + 1);
});

test("missing watchlist markets load four at a time", async ({ page }) => {
  const [first] = await sample(page);
  await mockLiveFeeds(page);
  const ids = Array.from({ length: 12 }, (_, i) => String(900001 + i));
  let running = 0;
  let peak = 0;
  await page.route(/\/api\/markets\/9000\d\d$/, async (route) => {
    peak = Math.max(peak, ++running);
    await new Promise((resolve) => setTimeout(resolve, 80));
    running--;
    const id = route.request().url().split("/").at(-1)!;
    await route.fulfill({
      json: { ...first, id, question: "Saved market " + id },
    });
  });
  await page.addInitScript(
    (ids) => localStorage.setItem("watchlist", JSON.stringify(ids)),
    ids,
  );
  await page.goto("/?tab=watchlist");
  await expect(page.locator(".row-title")).toHaveCount(12);
  expect(peak).toBe(4);
});

test("a first visit follows the system theme until one is chosen", async ({
  page,
}) => {
  const html = page.locator("html");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?sample=1");
  await expect(html).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => localStorage.getItem("theme"))).toBeNull();
  await page.emulateMedia({ colorScheme: "light" });
  await page.reload();
  await expect(html).not.toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: /dark/i }).click();
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
});

for (const [platform, keys] of [
  ["MacIntel", "⌘K"],
  ["Win32", "Ctrl+K"],
])
  test(`the palette shortcut reads ${keys} on ${platform}`, async ({
    page,
  }) => {
    await page.addInitScript(
      (value) =>
        Object.defineProperty(navigator, "platform", { get: () => value }),
      platform,
    );
    await page.goto("/?sample=1");
    await expect(page.locator(".cmd-btn")).toHaveText(keys);
    await expect(page.locator("footer kbd")).toHaveText(keys);
  });

test("single-key shortcuts can be turned off and stay off", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  const nav = page.locator("nav");
  await expect(page.locator(".row-title").first()).toBeVisible();
  const run = async (name: string) => {
    await page.keyboard.press("Control+k");
    await page.getByLabel("Command palette search").fill("single-key");
    await page.getByRole("option", { name }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  await run("Turn off single-key shortcuts");
  await page.reload();
  await expect(page.locator(".row-title").first()).toBeVisible();
  await page.keyboard.press("4");
  await page.keyboard.press("/");
  await expect(nav.getByRole("button", { name: "Markets" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByLabel("Search markets")).not.toBeFocused();
  await run("Turn on single-key shortcuts");
  await page.keyboard.press("4");
  await expect(nav.getByRole("button", { name: "Landscape" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("the landscape steps through contracts from the keyboard and announces them", async ({
  page,
}) => {
  await page.goto("/?sample=1&tab=landscape");
  const map = page.getByRole("img", { name: /3D market landscape/ });
  const title = page.locator(".map-value > span:last-child");
  const status = page.locator(".map [role=status]");
  await expect(status).toBeEmpty();
  await map.focus();
  await page.keyboard.press("Home");
  const first = await status.textContent();
  expect(first).not.toBe("");
  await page.keyboard.press("PageDown");
  await expect(status).not.toHaveText(first!);
  const question = await title.evaluate((el) => el.firstChild!.textContent);
  await expect(status).toContainText(question!);
  await page.keyboard.press("PageUp");
  await expect(status).toHaveText(first!);
  await expect(
    page.getByRole("button", { name: "Previous contract by volume" }),
  ).toBeDisabled();
  await page.keyboard.press("PageDown");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: question! }),
  ).toBeVisible();
  await expect(map).toHaveCSS("touch-action", "pan-y");
});

test("sector widths match their shares and the legend filters", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  const parts = page.locator(".sector-bar > span");
  const names = page.locator(".sector-legend button");
  await expect(names.first()).toBeVisible();
  await expect(names).toHaveCount(await parts.count());
  const [widths, shares] = await parts.evaluateAll((all) => [
    all.map((el) => el.getBoundingClientRect().width),
    all.map((el) =>
      parseFloat((el as HTMLElement).title.match(/\(([\d.]+)%\)/)![1]),
    ),
  ]);
  const total = widths.reduce((sum, w) => sum + w, 0);
  widths.forEach((width, i) =>
    expect(Math.abs((width / total) * 100 - shares[i])).toBeLessThan(1),
  );
  await names.filter({ hasText: "Economy" }).click();
  await expect(page).toHaveURL(/category=Economy/);
  await expect(
    page.getByRole("button", { name: "Economy", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("the depth table adds up order value level by level", async ({ page }) => {
  await mockLiveFeeds(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  const bids = page.locator("dialog .depth table").first();
  await expect(bids.locator("th").last()).toHaveText("Total value");
  const totals = await bids
    .locator("tbody td:last-child")
    .evaluateAll((cells) =>
      cells.map((cell) =>
        Number(cell.getAttribute("title")!.replace(/[$,]/g, "")),
      ),
    );
  expect(totals.length).toBeGreaterThan(1);
  expect(totals).toEqual([...totals].sort((a, b) => a - b));
});

test("phones show and change the current sort", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto("/?sample=1");
  const sort = page.getByLabel("Sort by");
  await expect(sort).toHaveValue("volume24h");
  const markets = await sample(page);
  const deepest = markets.reduce(
    (a: { liquidity: number }, b: { liquidity: number }) =>
      b.liquidity > a.liquidity ? b : a,
  );
  await sort.selectOption("liquidity");
  await expect(page.locator(".row-title").first()).toContainText(
    deepest.question,
  );
  await page.getByRole("button", { name: /high to low\. Reverse/ }).click();
  await expect(page.locator(".row-title").first()).not.toContainText(
    deepest.question,
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(sort).toBeHidden();
});

test("phone dialogs keep the quote source, percentages and position values in view", async ({
  page,
}) => {
  await page.setViewportSize(phone);
  await mockLiveFeeds(page, 0, {}, true);
  await page.routeWebSocket(/\/ws\/market/, (socket) =>
    socket.onMessage((m) =>
      socket.send(
        m === "PING"
          ? "PONG"
          : JSON.stringify({
              event_type: "book",
              bids: [{ price: 0.4, size: 100 }],
              asks: [{ price: 0.42, size: 100 }],
            }),
      ),
    ),
  );
  await page.goto("/");
  await expect(page.locator(".market-panel .ws-pill")).toBeVisible();
  await page.getByRole("button", { name: "Compare markets" }).click();
  const heights = await page
    .locator(".picker-list button")
    .evaluateAll((rows) =>
      rows.map((row) => {
        const value = row.lastElementChild as HTMLElement;
        return (
          value.getBoundingClientRect().height /
          parseFloat(getComputedStyle(value).lineHeight)
        );
      }),
    );
  expect(heights.length).toBeGreaterThan(0);
  expect(Math.max(...heights)).toBeLessThan(1.6);
  await page.goto("/?tab=traders&wallet=" + sharp);
  const dialog = page.getByRole("dialog", { name: "Wallet positions" });
  await dialog.getByRole("button", { name: /^Open/ }).click();
  const row = dialog.locator(".positions-table tbody tr").first();
  await expect(row.locator(".pos-value")).toBeInViewport();
  await expect(row.locator(".pos-pnl")).toBeInViewport();
  expect(await overflow(page, ".positions-table")).toBe(0);
});

for (const theme of ["light", "dark"])
  test(`phone views and dialogs pass the accessibility scan in ${theme}`, async ({
    page,
  }) => {
    test.setTimeout(90000);
    await page.setViewportSize(phone);
    await page.addInitScript(
      ([theme, wallet]) => {
        localStorage.setItem("theme", theme);
        localStorage.setItem(
          "bckfv.trackedWallets.v1",
          JSON.stringify([{ wallet, name: "SharpFlow" }]),
        );
      },
      [theme, sharp],
    );
    const [a, b] = await sample(page);
    const scan = async (url: string, ready: string) => {
      await page.goto(url);
      await page.locator(ready).first().waitFor();
      await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
      await settle(page);
      const found = await page.evaluate(async () => {
        const report = await axe.run(document, {
          runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
        });
        return report.violations.map((v) => [
          v.id,
          v.nodes.slice(0, 3).map((n) => n.target + " " + n.failureSummary),
        ]);
      });
      expect.soft(found, url).toEqual([]);
      expect
        .soft(await page.evaluate(() => document.body.scrollWidth), url)
        .toBeLessThanOrEqual(390);
    };
    await scan(`/?sample=1&compare=${b.id}#${a.id}`, "dialog .comparison-note");
    await mockLiveFeeds(page);
    await scan(`/#${a.id}`, "dialog .depth");
    await scan(`/?wallet=${sharp}`, ".dossier-tabs");
    await scan("/?tab=watchlist&view=wallets", ".tracked-list");
    await scan("/?tab=landscape", ".map-value");
  });

test("labels use the text face and figures keep the fixed-width one", async ({
  page,
}) => {
  await page.goto("/?sample=1");
  const table = page.locator(".markets");
  await expect(table.locator("tbody td.daily").first()).toHaveCSS(
    "font-family",
    /mono/i,
  );
  for (const heading of await table.locator("th button").all())
    await expect(heading).not.toHaveCSS("font-family", /^[^,]*mono/i);
});

test("both themes share the tighter panel padding on a phone", async ({
  page,
}) => {
  await page.setViewportSize(phone);
  for (const theme of ["light", "dark"]) {
    await page.goto("/?sample=1");
    await page.evaluate((t) => localStorage.setItem("theme", t), theme);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.locator(".market-panel")).toHaveCSS("padding", "16px");
  }
});

test("dropdowns keep a readable arrow on every surface", async ({ page }) => {
  // The lowest contrast between the arrow stroke and the fill behind it.
  const contrast = (select: Locator) =>
    select.evaluate((el) => {
      const { backgroundImage, backgroundColor } = getComputedStyle(el);
      const stroke = /stroke='%23([0-9a-f]{6})'/.exec(backgroundImage)?.[1];
      const fill = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(backgroundColor);
      if (!stroke || !fill) return 0;
      const luminance = (rgb: number[]) =>
        rgb
          .map((v) => v / 255)
          .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const [dark, light] = [
        luminance(stroke.match(/../g)!.map((v) => parseInt(v, 16))),
        luminance(fill.slice(1).map(Number)),
      ].sort((a, b) => a - b);
      return (light + 0.05) / (dark + 0.05);
    });
  await page.goto("/?sample=1");
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => localStorage.setItem("theme", t), theme);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.getByRole("button", { name: /Filters/ }).click();
    const selects = page.locator(".pager select, dialog select");
    await expect(selects).toHaveCount(4);
    for (const select of await selects.all())
      expect(await contrast(select), theme).toBeGreaterThanOrEqual(4);
    await page.keyboard.press("Escape");
    await page.setViewportSize(phone);
    const sort = page.locator(".sort-bar select");
    await expect(sort).toBeVisible();
    expect(await contrast(sort), theme).toBeGreaterThanOrEqual(4);
  }
});

test("the slippage readout and cash flows fit the dialog on a phone", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.setViewportSize(phone);
  await page.goto("/");
  await page.getByRole("button", { name: "Market details" }).click();
  const readout = page.locator(".sim-readout");
  await expect(readout).toHaveCSS("display", "grid");
  await expect(readout).toHaveCSS("border-bottom-width", "0px");
  const widths = await readout
    .locator(":scope > div")
    .evaluateAll((cells) => cells.map((el) => el.clientWidth));
  expect(widths.length).toBeGreaterThan(1);
  expect(Math.min(...widths)).toBeGreaterThan(120);
  const columns = await readout.evaluate(
    (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
  );
  expect(columns).toBeGreaterThan(1);

  await page.goto(`/?tab=traders&wallet=${sharp}`);
  await page.getByRole("button", { name: /^Deposits/ }).click();
  await expect(page.locator(".cashflow-table")).toContainText("Withdrawal");
  expect(await overflow(page, ".wallet-modal")).toBe(0);
  await expect(page.locator(".cashflow-table a").first()).toBeInViewport();
});

test("forced colors fill pressed switches and keep share bars visible", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/?sample=1");
  const period = page.getByRole("group", { name: "History period" });
  const color = (pressed: boolean) =>
    period
      .locator(`[aria-pressed=${pressed}]`)
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await color(true)).not.toBe(await color(false));
  const bars = page.locator(".sector-bar span");
  expect(await bars.count()).toBeGreaterThan(1);
  for (const bar of await bars.all()) await expect(bar).toBeVisible();
  const shares = await bars.evaluateAll((all) =>
    all.map((el) => getComputedStyle(el).backgroundColor),
  );
  expect(new Set(shares).size).toBe(shares.length);
});

test("forced colors keep the selected mover in system colors", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/?sample=1");
  await page.locator(".rail-row").nth(1).click();
  const row = page.locator(".rail-row[aria-pressed=true]");
  await expect(row).toHaveCount(1);
  const styles = await row.evaluate((el) => {
    const probe = document.body.appendChild(document.createElement("i"));
    const system = (name: string) => {
      probe.style.color = name;
      return getComputedStyle(probe).color;
    };
    const allowed = ["ButtonText", "CanvasText"].map(system);
    const highlight = system("Highlight");
    probe.remove();
    const frame = getComputedStyle(el, "::before");
    return {
      adjust: getComputedStyle(el).forcedColorAdjust,
      strays: [el, ...el.querySelectorAll("*")]
        .map((node) => getComputedStyle(node).color)
        .filter((color) => !allowed.includes(color)),
      framed:
        frame.borderTopStyle === "solid" && frame.borderTopColor === highlight,
    };
  });
  expect(styles).toEqual({ adjust: "auto", strays: [], framed: true });
});

test("the axis labels stay inside the landscape at every camera angle", async ({
  page,
}) => {
  await page.goto("/?sample=1&tab=landscape");
  const map = page.getByRole("img", { name: /3D market landscape/ });
  const press = async (key: string, times: number) => {
    for (let i = 0; i < times; i++) await page.keyboard.press(key);
  };
  const outside = () =>
    map.evaluate((el) => {
      const { x, y, width, height } = (el as unknown as SVGSVGElement).viewBox
        .baseVal;
      return [...el.querySelectorAll("text")]
        .filter((text) => {
          const box = text.getBBox();
          return (
            box.x < x ||
            box.y < y ||
            box.x + box.width > x + width ||
            box.y + box.height > y + height
          );
        })
        .map((text) => text.textContent);
    });
  for (const size of [{ width: 1280, height: 800 }, phone]) {
    await page.setViewportSize(size);
    await page.getByRole("button", { name: "Reset camera" }).click();
    await map.focus();
    await press("ArrowRight", 5);
    await press("ArrowDown", 3);
    const volume = map.getByText("Volume", { exact: true });
    expect(Number(await volume.getAttribute("y"))).toBeLessThanOrEqual(484);
    expect(await outside()).toEqual([]);
    await press("ArrowDown", 8);
    for (let turn = 0; turn < 16; turn++) {
      await press("ArrowRight", 4);
      expect(await outside(), `turn ${turn}`).toEqual([]);
      await expect(volume).toBeVisible();
      await expect(map.getByText("Liquidity", { exact: true })).toBeVisible();
      await expect(map.getByText(/^\d+d$/).first()).toBeVisible();
    }
  }
});

test("one live region announces loading, the failure and the retry", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/markets", async (route) => {
    await held;
    await route.fulfill({ status: 502 });
  });
  await page.goto("/");
  const status = page.locator("main > [role=status]");
  await expect(status).toHaveText("Loading markets");
  await expect(status).not.toHaveAttribute("aria-busy");
  await expect(page.locator(".page-skeleton")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  const region = await status.elementHandle();
  const same = () =>
    status.evaluate((el, first) => el === first && el.isConnected, region);
  release();
  await expect(status).toHaveText("Unable to load markets");
  expect(await same()).toBe(true);
  await page.unroute("**/api/markets");
  await mockLiveFeeds(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".market-panel")).toBeVisible();
  await expect(status).toBeEmpty();
  expect(await same()).toBe(true);
});
