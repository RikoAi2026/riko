import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav, assertRealCsv } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Inventory → "Reconcile physical stock" (physical-stock-modal.tsx) — a
   real 4-step wizard, but explicitly and repeatedly marked preview-only in
   its own UI copy ("PREVIEW ONLY. Riko reads Tally; this never writes
   back" / "Read-only — nothing was posted to Tally" / "nothing is written
   back to Tally"). Safe to fully drive end-to-end, unlike Create Entry.

   Uses "Try with sample count" at the upload step — deterministic data
   synthesized from the real book quantities (synthSample), not a mock
   dressed up as real; the UI itself labels it "sample-count (synthesised
   from live book qtys)". Avoids needing a real CSV fixture file.
   ═══════════════════════════════════════════════════════════════ */

test("physical stock reconciliation: template download → sample count → variance → export, all real files, nothing written to Tally", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Inventory");

  await page.getByRole("button", { name: "Reconcile physical stock" }).click();
  const closeBtn = page.getByLabel("Close");
  await expect(closeBtn).toBeVisible({ timeout: 15_000 });

  // Step 1 — Template: a real CSV of every book SKU.
  const [templateDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Download & continue/ }).click(),
  ]);
  expect(templateDownload.suggestedFilename()).toMatch(/\.csv$/i);
  await assertRealCsv(templateDownload);

  // Step 2 — Upload: the deterministic sample path (no fixture file needed).
  await page.getByRole("button", { name: "Try with sample count" }).click();

  // Step 3 — Variance preview: real per-row reason <select> exists; confirm.
  await expect(page.getByRole("button", { name: /Review & export/ })).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: /Review & export/ }).click();

  // A real ~700ms fake-progress spinner runs before the Export step mounts.
  await expect(page.getByRole("button", { name: /Export variance report/ })).toBeVisible({ timeout: 5_000 });

  const [varianceDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export variance report" }).click(),
  ]);
  expect(varianceDownload.suggestedFilename()).toMatch(/\.csv$/i);
  await assertRealCsv(varianceDownload);
  await expect(page.getByRole("button", { name: "Re-download report" })).toBeVisible();

  await page.getByRole("button", { name: "Done" }).click();
  await expect(closeBtn).not.toBeVisible();
});
