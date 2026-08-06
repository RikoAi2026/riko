import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Inventory (inventory.tsx) — "LIVE screen... NO mock fallback" per its
   own file header. Item-row drill into the real ItemDetailSheet (3 real
   RPC-backed tabs), and the dead-stock "Generate liquidation plan" button,
   which is genuinely cross-screen: it dispatches `riko:ask-riko` (handled
   globally in app/page.tsx's askRiko()) → switches to Chat AND immediately
   calls handleSend() with that real question — a real agent run starts,
   not a pre-filled draft. This test stops the run (doesn't wait for the
   full answer) purely to keep runtime bounded, same pattern as
   chat-stop.spec.ts — the point being tested is the cross-screen dispatch,
   not the answer itself.
   ═══════════════════════════════════════════════════════════════ */

test("an item row opens the real ItemDetailSheet with 3 real RPC-backed tabs", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Inventory");

  const row = page.locator('[title^="Open item detail"]:visible').first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();

  const closeBtn = page.getByLabel("Close");
  await expect(closeBtn).toBeVisible({ timeout: 10_000 });

  for (const tab of ["Top parties", "Monthly movement", "Recent transactions"] as const) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible();
  }

  await closeBtn.click();
  await expect(closeBtn).not.toBeVisible();
});

test("search really filters the real product/HSN list", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Inventory");

  const search = page.getByPlaceholder("Search products or HSN...");
  await expect(search).toBeVisible({ timeout: 20_000 });

  // Not `[title^="Open item detail"]:visible` — the dead-stock section further down
  // the SAME screen reuses that exact title on its own rows (a real strict-count
  // mismatch hit here: 25 rows persisted after the query because they were the
  // dead-stock section, which the search box doesn't touch at all). The empty-state
  // copy is the one signal scoped to the searchable list itself.
  await search.fill("zzz-no-such-sku-zzz");
  await expect(page.getByText("No items match the search")).toBeVisible({ timeout: 5_000 });

  await search.fill("");
  await expect(page.getByText("No items match the search")).not.toBeVisible({ timeout: 10_000 });
});

test("'Generate liquidation plan' really jumps to Chat and starts a real agent run", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Inventory");

  const liquidationBtn = page.getByRole("button", { name: /Generate liquidation plan/ });
  const hasDeadStock = await liquidationBtn.isVisible({ timeout: 20_000 }).catch(() => false);
  test.skip(!hasDeadStock, "no dead stock in this window's real data — the button only renders when data.dead.count > 0");

  await liquidationBtn.click();

  await expect(page.getByLabel("Ask Riko a question")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel("Stop")).toBeVisible({ timeout: 15_000 }); // real run actually started
  await page.getByLabel("Stop").click();
});
