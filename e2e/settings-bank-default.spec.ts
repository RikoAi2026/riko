import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Settings → Bank Details (the default tab — only "Bank Details" and
   "Integrations" are exposed in the tab bar per VISIBLE_SETTINGS_TAB_IDS
   in settings.tsx; every other sub-tab is mock-only and unreachable by
   clicking, so this test doesn't try them).

   "Set default"/"Default" star toggle is one of the few settings.tsx
   actions that's genuinely REAL: no write-back RPC exists for bank
   ledgers (they're read-only from Tally), so the choice persists
   client-side via src/lib/default-bank.ts (`riko:invoice-default-bank:
   {companyId}` in localStorage) and drives the invoice's pre-selected
   bank. This test proves the click actually persists, not just flips
   a class in the DOM.
   ═══════════════════════════════════════════════════════════════ */

test("Bank Details 'Set default' persists to localStorage, not just the DOM", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Settings");

  const firstRow = page.locator("table tbody tr").first();
  await expect(firstRow).toBeVisible({ timeout: 30_000 });
  const ledgerName = (await firstRow.locator("td").first().innerText()).split("\n")[0].trim();

  const toggle = firstRow.getByTitle(/(Set as the default account|Default account for invoices)/);
  const wasDefault = (await toggle.getAttribute("title"))?.includes("click to unset");
  await toggle.click();

  if (wasDefault) {
    // was ON → now OFF: the localStorage entry for this company is cleared.
    await expect(firstRow.getByTitle("Set as the default account for invoices")).toBeVisible();
    const stillStored = await page.evaluate((name) => {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i)!;
        if (k.startsWith("riko:invoice-default-bank:") && window.localStorage.getItem(k) === name) return true;
      }
      return false;
    }, ledgerName);
    expect(stillStored).toBe(false);
  } else {
    // was OFF → now ON: a real localStorage entry now holds this exact ledger name.
    await expect(firstRow.getByTitle("Default account for invoices — click to unset")).toBeVisible();
    const stored = await page.evaluate((name) => {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i)!;
        if (k.startsWith("riko:invoice-default-bank:") && window.localStorage.getItem(k) === name) return true;
      }
      return false;
    }, ledgerName);
    expect(stored).toBe(true);
  }
});

test("Bank ledger group radio switches between real Bank Accounts / Bank OD A/c ledger sets", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Settings");

  const radiogroup = page.getByRole("radiogroup", { name: "Bank ledger group" });
  await expect(radiogroup).toBeVisible({ timeout: 30_000 });

  const odRadio = radiogroup.getByRole("radio", { name: "Bank OD A/c" });
  const accountsRadio = radiogroup.getByRole("radio", { name: "Bank Accounts" });
  await expect(accountsRadio).toHaveAttribute("aria-checked", "true");

  await odRadio.click();
  await expect(odRadio).toHaveAttribute("aria-checked", "true");
  await expect(accountsRadio).toHaveAttribute("aria-checked", "false");

  // Real refetch (get_bank_ledgers for the OD group) — either real OD rows load,
  // or the screen's own honest empty state for a group with none, never a stall.
  const table = page.locator("table tbody tr").first();
  const empty = page.getByText(/No ledgers under/);
  await expect(table.or(empty)).toBeVisible({ timeout: 30_000 });

  await accountsRadio.click();
  await expect(accountsRadio).toHaveAttribute("aria-checked", "true");
});

test("Settings tab bar really switches between Bank Details and Integrations", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Settings");

  // "Bank Details" is the default tab — its own radiogroup is a stable signal
  // of which tab is actually rendered.
  await expect(page.getByRole("radiogroup", { name: "Bank ledger group" })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Integrations", exact: true }).click();
  // SectionCard's title renders as a plain <p>, not a heading element — getByRole
  // "heading" would never match it regardless of state (a real bug hit writing this:
  // it looked like a flaky/backend failure but was a wrong-role locator). The WAMe
  // card is the one stable, unique signal that this tab actually rendered.
  await expect(page.getByTestId("integration-card-wame")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("radiogroup", { name: "Bank ledger group" })).not.toBeVisible();

  await page.getByRole("button", { name: "Bank Details", exact: true }).click();
  await expect(page.getByRole("radiogroup", { name: "Bank ledger group" })).toBeVisible({ timeout: 10_000 });
});
