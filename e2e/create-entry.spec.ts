import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Create Entry (create-entry.tsx) — ⚠ SAFE SUBSET ONLY.

   Confirmed by direct code read: "Create voucher" / "Create ledger" /
   "Create stock item" call createVoucher()/createLedger()/createStockItem()
   (create-entry-live.ts), which INSERT REAL rows via the live RPC gateway
   into the same shared dev database Sales/Inventory read from
   (pushed_to_tally = false, queued for a real Tally connector sync). There
   is NO delete/void/cancel RPC anywhere in the codebase for any of these —
   once created, nothing in the app can remove it.

   This file deliberately NEVER calls .click() on a "Create voucher" /
   "Create ledger" / "Create stock item" button, under ANY circumstance —
   only tab switching and the safe, local-state-only add/remove row
   controls are exercised. Do not extend this file to actually submit
   without explicit human sign-off (see the PR/handover notes).
   ═══════════════════════════════════════════════════════════════ */

test("tab switching between Voucher/Ledger/Stocks shows the right disabled submit button — never clicked", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Create Entry");

  // Scoped to the tab bar specifically — a bare "Ledger" name/role match is
  // ambiguous with the Voucher tab's own `aria-label="Ledger"` combobox (a real
  // strict-mode violation hit here), since both are visible on initial load.
  const tabs = page.getByTestId("create-entry-tabs");

  const voucherSubmit = page.getByRole("button", { name: "Create voucher", exact: true });
  await expect(voucherSubmit).toBeVisible({ timeout: 20_000 });
  await expect(voucherSubmit).toBeDisabled(); // required fields empty — real validation, not decorative

  await tabs.getByRole("button", { name: "Ledger", exact: true }).click();
  const ledgerSubmit = page.getByRole("button", { name: "Create ledger", exact: true });
  await expect(ledgerSubmit).toBeVisible();
  await expect(ledgerSubmit).toBeDisabled();

  await tabs.getByRole("button", { name: "Stocks", exact: true }).click();
  const stockSubmit = page.getByRole("button", { name: "Create stock item", exact: true });
  await expect(stockSubmit).toBeVisible();
  await expect(stockSubmit).toBeDisabled();

  await tabs.getByRole("button", { name: "Voucher", exact: true }).click();
  await expect(voucherSubmit).toBeVisible();
});

test("Voucher tab: Add/Remove stock item and ledger-line rows are safe local UI, no submit involved", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Create Entry");

  await expect(page.getByRole("button", { name: "Create voucher", exact: true })).toBeVisible({ timeout: 20_000 });

  // Voucher type defaults to something with stock rows visible (not Receipt/Payment/
  // Contra/Journal, where the stock block is hidden) — the "Add stock item" control
  // itself only renders when applicable, so skip gracefully if this default doesn't show it.
  const addStock = page.getByRole("button", { name: "Add stock item" });
  if (await addStock.isVisible({ timeout: 5_000 }).catch(() => false)) {
    const stockRows = page.getByLabel("Remove stock item");
    const before = await stockRows.count();
    await addStock.click();
    await expect(stockRows).toHaveCount(before + 1);
    await stockRows.last().click();
    await expect(stockRows).toHaveCount(before);
  }

  const addLedger = page.getByRole("button", { name: "Add ledger" });
  await expect(addLedger).toBeVisible({ timeout: 10_000 });
  const ledgerRows = page.getByLabel("Remove line");
  const beforeLedger = await ledgerRows.count();
  await addLedger.click();
  await expect(ledgerRows).toHaveCount(beforeLedger + 1);
  // Remove is disabled when only one line remains — only remove back down to 1.
  if (beforeLedger + 1 > 1) {
    await ledgerRows.last().click();
    await expect(ledgerRows).toHaveCount(beforeLedger);
  }

  await expect(page.getByRole("button", { name: "Create voucher", exact: true })).toBeVisible();
});
