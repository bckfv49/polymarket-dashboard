import { expect, test } from "@playwright/test";

test("the project URL keeps demo navigation and assets under the same prefix", async ({
  page,
  baseURL,
}) => {
  const outside: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.href.startsWith(baseURL!)) return route.continue();
    if (url.hostname !== "polymarket-upload.s3.us-east-2.amazonaws.com")
      outside.push(url.href);
    return route.abort();
  });
  await page.goto("./?sample=1");
  await expect(page.locator(".feed")).toContainText("Sample");
  await expect(page.locator(".series").first()).toBeVisible();
  await expect(page.locator(".brand img")).toHaveJSProperty("complete", true);
  expect(
    await page
      .locator(".brand img")
      .evaluate((el: HTMLImageElement) => el.naturalWidth),
  ).toBeGreaterThan(0);
  await page.locator(".row-title").first().click();
  await expect(page).toHaveURL(/\?sample=1#\d+$/);
  await page.reload();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new URL("?sample=1", baseURL).href);
  expect(
    await page
      .getByText("Return to live feed")
      .evaluate((a: HTMLAnchorElement) => a.href),
  ).toBe(baseURL);
  expect(outside).toEqual([]);
});

test("the static build loads the dated sample after an upstream outage", async ({
  page,
}) => {
  await page.route("https://**/*", (route) => route.abort());
  await page.goto("./");
  await expect(page.locator(".feed")).toContainText("Sample");
  await expect(page.locator(".notice")).toContainText("Live feed unavailable");
  await expect(page.locator(".series").first()).toBeVisible();
});
