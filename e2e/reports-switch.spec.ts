import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Reports' own report-type <select> (reports.tsx's REPORT_TEMPLATES) — an
   untested control surface: switching it swaps which live report renders
   below. Each template's name appears verbatim in the subtitle line
   ("{template.name}, straight from Tally…"), so that's a stable, DRY way
   to confirm the switch actually re-rendered different real content,
   without needing to know each report's own internal markup.
   ═══════════════════════════════════════════════════════════════ */

test("switching the report dropdown loads a different real report each time", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Reports");

  const select = page.locator('[data-testid="report-select"]');
  await expect(select).toHaveValue("profit_and_loss", { timeout: 30_000 });

  const templates: { value: string; name: string }[] = [
    { value: "balance_sheet", name: "Balance Sheet" },
    { value: "ledger", name: "Ledger Report" },
    { value: "top_customers", name: "Top Selling Customers" },
  ];

  for (const { value, name } of templates) {
    await select.selectOption(value);
    await expect(select).toHaveValue(value);
    await expect(page.getByText(`${name}, straight from Tally`, { exact: false })).toBeVisible({ timeout: 30_000 });
  }

  // Back to the default — confirms the switch works both ways, not just forward.
  await select.selectOption("profit_and_loss");
  await expect(page.getByText("Profit & Loss, straight from Tally", { exact: false })).toBeVisible({ timeout: 30_000 });
});
