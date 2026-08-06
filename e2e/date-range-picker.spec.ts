import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   DashboardDateRange (src/components/dashboard/date-range-picker.tsx) —
   shared by Dashboard, Day Book and Reports, tested once here via
   Dashboard. Real, client-computed periods (no RPC on click) driving a
   real re-fetch of the dashboard data (setDashboardPeriod), not a static
   label.

   Only renders once fetchDashboardPeriods() resolves with ≥1 real FY —
   this test skips itself (not fails) if that hasn't loaded, same pattern
   as this suite's other real-data-dependent tests.
   ═══════════════════════════════════════════════════════════════ */

test("Previous/Next period steppers and presets really change the reporting window", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Dashboard");

  const trigger = page.getByTitle("Reporting window — re-scopes Sale, Purchase, P&L and the charts");
  const loaded = await trigger.isVisible({ timeout: 20_000 }).catch(() => false);
  test.skip(!loaded, "dashboard periods haven't loaded in this window — picker doesn't render without ≥1 real FY");

  const original = await trigger.innerText();

  await page.getByLabel("Previous period").click();
  await expect(trigger).not.toHaveText(original, { timeout: 10_000 });

  await page.getByLabel("Next period").click();
  await expect(trigger).toHaveText(original, { timeout: 10_000 });

  // Presets — open the menu, pick "This month", confirm the label becomes a
  // real "Mon YYYY" (not just that the menu closed).
  await trigger.click();
  await page.getByRole("button", { name: "This month", exact: true }).click();
  await expect(trigger).toHaveText(/[A-Za-z]{3} \d{4}/, { timeout: 10_000 });

  await trigger.click();
  await page.getByRole("button", { name: "All time", exact: true }).click();
  await expect(trigger).toHaveText("All time", { timeout: 10_000 });
});
