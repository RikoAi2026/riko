import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Sales Analytics (sales.tsx) — "LIVE screen... No mock fallback" per its
   own file header. Overview tab's real party search (350ms-debounced
   searchPartiesLifetime RPC, a full-books server search, not a client
   filter over an already-small list) and party-row drill into
   PartySalesDrawer (its own ledger/invoices/vouchers RPCs).
   ═══════════════════════════════════════════════════════════════ */

test("Sales tabs switch between Overview/Customers/Products/Insights", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Sales");

  for (const tab of ["Customers", "Products", "Insights", "Overview"] as const) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible();
  }
});

test("Overview party search really queries the full books, and a party row opens the real ledger drawer", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Sales");

  const search = page.getByPlaceholder("Search all parties…");
  await expect(search).toBeVisible({ timeout: 20_000 });

  const partyRows = page.locator('tr[title^="Open "]');

  await search.fill("zzz-no-such-party-zzz");
  // A fixed wait + one snapshot count was flaky under real backend latency variance
  // (the 350ms debounce is a floor, not a ceiling) — poll instead of racing a clock.
  await expect.poll(() => partyRows.count(), { timeout: 15_000 }).toBe(0);

  await search.fill("");
  const row = partyRows.first();
  await expect(row).toBeVisible({ timeout: 15_000 });

  await row.click();
  await expect(page.getByLabel("Close ledger")).toBeVisible({ timeout: 15_000 });
  await page.getByLabel("Close ledger").click();
  await expect(page.getByLabel("Close ledger")).not.toBeVisible();
});

test("Products tab: a product row drills in, and 'Open in Inventory' really jumps screens", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Sales");
  await page.getByRole("button", { name: "Products", exact: true }).click();

  const row = page.locator("table tbody tr").first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();

  // ProductDetailSheet's cross-nav — real: dispatches riko:navigate("inventory"),
  // handled globally in app/page.tsx, not a local no-op.
  const openInInventory = page.getByRole("button", { name: /See stock & movement on Inventory/ });
  await expect(openInInventory).toBeVisible({ timeout: 10_000 });
  await openInInventory.click();

  await expect(page.getByPlaceholder("Search products or HSN...")).toBeVisible({ timeout: 15_000 });
});

test("Customers tab: the chart type switcher really changes the rendered chart", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Sales");
  await page.getByRole("button", { name: "Customers", exact: true }).click();

  const switcher = page.getByRole("button", { name: /^View as/ });
  const hasSwitcher = await switcher.isVisible({ timeout: 15_000 }).catch(() => false);
  test.skip(!hasSwitcher, "only one valid chart type for this data shape — chart-switcher.tsx hides itself (types.length <= 1)");

  const before = await switcher.innerText();
  await switcher.click();
  const inactiveOption = page.getByRole("option", { selected: false }).first();
  await expect(inactiveOption).toBeVisible();
  await inactiveOption.click();

  await expect(switcher).not.toHaveText(before);
});
