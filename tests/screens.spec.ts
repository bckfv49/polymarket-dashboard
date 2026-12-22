import { test, expect } from "@playwright/test";

// Opt in locally when refreshing README screenshots against a running release.
test("capture live terminal screens", async ({ page }) => {
  test.skip(!process.env.LIVE_SCREENSHOTS);
  test.setTimeout(100000);
  const dir = process.env.LIVE_SCREENSHOTS;
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  async function capture(name: string) {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
    await page.screenshot({ path: dir + "/" + name + ".png" });
  }
  await page.setViewportSize({ width: 1440, height: 1040 });
  await page.goto("./", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".feed")).toContainText("Live", { timeout: 20000 });
  await expect(page.locator("svg.spark").first()).toBeVisible({
    timeout: 20000,
  });
  await expect(page.locator(".series").first()).toBeVisible({ timeout: 20000 });
  await page.waitForFunction(() =>
    Array.from(document.images).every((i) => i.complete),
  );
  await capture("overview");
  await page.setViewportSize({ width: 1280, height: 1120 });
  await page.getByRole("button", { name: "Market details" }).click();
  await expect(page.locator(".depth td").first()).toBeVisible({
    timeout: 18000,
  });
  await capture("detail");
  await page.getByRole("button", { name: "Trades", exact: true }).click();
  await expect(page.locator("dialog .scroll td").first()).toBeVisible({
    timeout: 18000,
  });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Landscape" }).click();
  await capture("landscape");
  await page.getByRole("button", { name: "Markets", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await capture("mobile");
  for (const width of [
    320, 360, 375, 430, 601, 780, 940, 948, 1024, 1110, 1280, 1440,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(120);
    const overflow = await page.evaluate(() =>
      [
        document.body,
        ...document.querySelectorAll(
          ".header-inner,.market-panel,.price-row,.table-section,.movers",
        ),
      ]
        .filter((e) => e.scrollWidth - e.clientWidth > 2)
        .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
    );
    expect(overflow, "Overflow at " + width + "px").toEqual([]);
  }
  expect(errors).toEqual([]);
});
