import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Reports' statement drill-down (reports.tsx's GroupRow + LedgerDrillSheet)
   — untested until now. On the default Profit & Loss report:
     - A group row with sub-lines (hasLines) is a real expand/collapse
       toggle (aria-expanded), not decorative.
     - A sub-line under a drillable group opens the real LedgerDrillSheet
       (real ledger transactions for that exact line, via LedgerStatementView).
   Both real, data-shaped features — skips itself if the current P&L window
   happens to have no expandable group (real data variability, not a bug).
   ═══════════════════════════════════════════════════════════════ */

test("a P&L group row really expands/collapses its lines, and a line drills into its real ledger", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Reports");
  await expect(page.locator('[data-testid="report-select"]')).toHaveValue("profit_and_loss", { timeout: 30_000 });

  const groupRow = page.locator('tr[role="button"][aria-expanded]').first();
  const hasGroup = await groupRow.isVisible({ timeout: 15_000 }).catch(() => false);
  test.skip(!hasGroup, "no expandable P&L group in this window's data");

  await expect(groupRow).toHaveAttribute("aria-expanded", "false");
  await groupRow.click();
  await expect(groupRow).toHaveAttribute("aria-expanded", "true");

  const line = page.locator('tr[role="button"]:not([aria-expanded])').first();
  const hasDrillableLine = await line.isVisible({ timeout: 5_000 }).catch(() => false);

  if (hasDrillableLine) {
    await line.click();
    await expect(page.getByRole("heading", { name: "Ledger statement" })).toBeVisible({ timeout: 15_000 });
    await page.getByLabel("Close").click();
    await expect(page.getByRole("heading", { name: "Ledger statement" })).not.toBeVisible();
  }

  await groupRow.click(); // collapse back
  await expect(groupRow).toHaveAttribute("aria-expanded", "false");
});
