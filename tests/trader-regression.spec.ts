import { expect, test, type Page } from "@playwright/test";
import { mockLiveFeeds } from "./feeds";

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
});

async function openProfile(page: Page) {
  await page.goto("/?tab=traders");
  await page.getByRole("button", { name: "Inspect SharpFlow" }).click();
  const dialog = page.getByRole("dialog", { name: "Wallet positions" });
  await expect(dialog.getByText("Fees & Rewards")).toBeVisible();
  return dialog;
}

test("keyboard search reopens after Escape and accepts uppercase wallet addresses", async ({
  page,
}) => {
  await mockLiveFeeds(page);
  await page.goto("/?tab=traders");
  const input = page.getByLabel("Search trader by username or 0x wallet");
  const option = page.getByRole("option", { name: /SharpFlow/ });
  await input.fill("sharp");
  await expect(option).toBeVisible();
  await input.press("Escape");
  await expect(option).toHaveCount(0);
  await input.press("ArrowDown");
  await expect(option).toBeVisible();
  await input.press("ArrowDown");
  await expect(input).toBeFocused();
  await expect(option).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await input.fill("0X" + "A".repeat(40));
  await input.press("Enter");
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "Desk a" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await input.click();
  await expect(page.getByRole("option")).toContainText("Desk a");
});

test("a profile returned for another wallet cannot supply figures or enter history", async ({
  page,
}) => {
  await mockLiveFeeds(page, 0, { wallet: "0x" + "9".repeat(40) });
  await page.goto("/?tab=traders");
  const input = page.getByLabel("Search trader by username or 0x wallet");
  await input.fill("0x" + "a".repeat(40));
  await input.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Wallet positions" });
  await expect(dialog.getByText(/Full profile unavailable/)).toBeVisible();
  await expect(dialog.getByText("All-time PnL")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await input.click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
});

test("a partial refresh cannot strand the profile on a missing deposit chart", async ({
  page,
}) => {
  await mockLiveFeeds(page, 7, { partial: true });
  const dialog = await openProfile(page);
  await dialog.getByRole("button", { name: "Net deposits" }).click();
  await expect(
    dialog.getByRole("slider", { name: "Net deposit history" }),
  ).toBeVisible();
  await mockLiveFeeds(page, 7, { cashflows: [] });
  await dialog.getByRole("button", { name: "Retry" }).click();
  const pnl = dialog.getByRole("slider", { name: "Economic PnL history" });
  await expect(pnl).toBeVisible();
  await pnl.press("Home");
  await expect(pnl).toHaveAttribute("aria-valuenow", "0");
});

test("a grouped fee interval stays in the ledger and out of the daily chart", async ({
  page,
}) => {
  const start = Date.UTC(2026, 0, 2) / 1000;
  await mockLiveFeeds(page, 0, {
    equityCurve: [0, 9, 10].map((delta, i) => ({
      timestamp: start + 86400 * delta,
      economicPnl: 0,
      realizedPnl: 0,
      unrealizedPnl: 0,
      volumeUsdc: 100 * i,
      walletIncome: 0,
      feesPaid: [-1, -101, -104][i],
    })),
  });
  const dialog = await openProfile(page);
  await dialog.getByText("Fees & Rewards").click();
  await expect(
    dialog.getByText(/Some daily snapshots are missing/),
  ).toBeVisible();
  await expect(dialog.locator(".deposit-kpis")).toContainText("7d —");
  await expect(dialog.locator(".fee-ledger-table")).toContainText(
    "Jan 2, 2026 – Jan 10, 2026",
  );
  const chart = dialog.getByRole("slider", { name: "Daily fees and rewards" });
  await expect(chart).toHaveAttribute("aria-valuemax", "1");
  await dialog.getByText("Cumulative").click();
  await expect(chart).toHaveAttribute("aria-valuemax", "2");
});
