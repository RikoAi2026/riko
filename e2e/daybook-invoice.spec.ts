import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Day Book → click any voucher row → the real Tax-Invoice modal
   (VoucherInvoice, daybook.tsx) → Download as PDF. A bespoke invoice
   PDF/share pair, NOT the shared ExportMenu reports/ledger use —
   built via buildInvoicePdf (src/lib/invoice-pdf.ts) + deliverFile
   (src/lib/file-download.ts, the same iOS-safe blob-download helper
   ledger-download.spec.ts already exercises).

   getByTitle, not getByRole name, for Download/Share — their visible
   text ("PDF"/"Share") is `hidden sm:inline`, so name-based locators
   would break on a mobile viewport; title is present at every size.
   ═══════════════════════════════════════════════════════════════ */

test("Day Book voucher row opens the real invoice, Download produces a real PDF", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Day Book");

  const row = page.getByTitle("View voucher detail").first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();

  const downloadBtn = page.getByTitle("Download as PDF");
  await expect(downloadBtn).toBeVisible({ timeout: 10_000 });

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    downloadBtn.click(),
  ]);

  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  const streamPath = await download.path();
  const fs = await import("node:fs");
  expect(fs.statSync(streamPath!).size).toBeGreaterThan(0);

  await page.getByLabel("Close").click();
  await expect(downloadBtn).not.toBeVisible();
});

test("invoice field customiser really removes a field (screen-only, no DB) and Reset restores it", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Day Book");

  await page.getByTitle("View voucher detail").first().click();
  await page.getByTitle("Remove fields from this invoice before printing").click();

  const removeBtn = page.locator('button[aria-label^="Remove "]').first();
  await expect(removeBtn).toBeVisible({ timeout: 10_000 });
  const fieldLabel = (await removeBtn.getAttribute("aria-label"))!.replace(/^Remove /, "");

  await removeBtn.click();
  await expect(page.getByText(fieldLabel, { exact: true })).not.toBeVisible();

  const resetBtn = page.getByTitle("Restore all fields");
  await expect(resetBtn).toBeVisible();
  await expect(resetBtn).toHaveText("Reset (1)");

  await resetBtn.click();
  await expect(page.getByText(fieldLabel, { exact: true })).toBeVisible();
  await expect(resetBtn).not.toBeVisible();

  await page.getByTitle("Remove fields from this invoice before printing").click(); // "Done"
});
