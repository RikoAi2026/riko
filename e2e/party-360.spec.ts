import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Party 360 (src/components/ui/party-360-drawer.tsx) — reached from AR/AP
   by clicking a party row (same entry point ledger-download.spec.ts uses
   for the Ledger tab). This covers its other two real actions:

   1. Bills tab → a bill card resolves and opens the SAME real VoucherInvoice
      modal daybook-invoice.spec.ts exercises (openBill fetches the actual
      Tally voucher, not a mock).
   2. Contact-info Edit/Save — real (persists via upsert_party_contact,
      shared with the reminder tab), but mutating a real party's email in
      shared dev data isn't something a test should do casually. Saving
      with the SAME value the field already had is a documented no-op in
      the component itself (`v !== (email ?? "")` guards the RPC call), so
      this only exercises the edit-toggle UI — never a real write.
   ═══════════════════════════════════════════════════════════════ */

test("Party 360 Bills tab opens the real voucher invoice for a bill", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "AR/AP");

  await page.locator('[data-testid="party-row-name"]:visible').first().click();
  await page.getByRole("button", { name: "Bills", exact: true }).click();

  const billCard = page.getByRole("button", { name: /^Open the invoice for bill/ }).first();
  await expect(billCard).toBeVisible({ timeout: 30_000 });
  await billCard.click();

  const downloadBtn = page.getByTitle("Download as PDF");
  await expect(downloadBtn).toBeVisible({ timeout: 15_000 });

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    downloadBtn.click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);

  // The still-mounted Party 360 drawer has its OWN "Close" button underneath —
  // VoucherInvoice's is the one that renders last, on top.
  await page.getByRole("button", { name: "Close" }).last().click();
});

test("Party 360 contact email Edit shows the real saved value, Save with no change is a safe no-op", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "AR/AP");

  await page.locator('[data-testid="party-row-name"]:visible').first().click();

  const editBtn = page.getByRole("button", { name: "Edit" });
  const hasEmail = await editBtn.isVisible({ timeout: 10_000 }).catch(() => false);
  test.skip(!hasEmail, "this party has no email on file — the Edit affordance only renders once one exists");

  await editBtn.click();
  const input = page.locator('input[type="email"]');
  await expect(input).toBeVisible();
  const original = await input.inputValue();
  expect(original.length).toBeGreaterThan(0);

  // Saving unchanged is a documented no-op in the component (no upsert_party_contact
  // call fires) — real UI, zero risk to this party's actual contact record.
  await page.getByRole("button", { name: "Save" }).click();
  await expect(input).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Edit" })).toBeVisible();
});
