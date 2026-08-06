import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Dashboard KPI tiles — every tappable tile fires a real `riko:drill`
   CustomEvent that opens MetricDrillSheet (dashboard.tsx's own comment:
   "Every tile is tappable → MetricDrillSheet drills to the verifiable
   voucher"). Receivables/Payables instead navigate straight to the
   Outstanding (AR/AP) screen via goOutstanding().

   kpi-tile-{label} is a data-testid added to the shared <Kpi> component
   (dashboard.tsx) — several tiles' visible ₹ values can coincide, so
   text alone isn't a safe locator; the label-derived testid is unique
   per tile.
   ═══════════════════════════════════════════════════════════════ */

test("KPI tile opens the real MetricDrillSheet with a matching heading", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Dashboard");

  const saleTile = page.locator('[data-testid="kpi-tile-sale"]:visible');
  await expect(saleTile).toBeVisible({ timeout: 15_000 });
  await saleTile.click();

  // MetricDrillSheet renders an <h3> with the same label the tile was clicked from.
  await expect(page.getByRole("heading", { name: "Sale", exact: true })).toBeVisible({ timeout: 10_000 });

  await page.getByLabel("Close").click();
  await expect(page.getByRole("heading", { name: "Sale", exact: true })).not.toBeVisible();
});

test("Receivables KPI tile navigates to the real Outstanding (AR/AP) screen", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Dashboard");

  const receivablesTile = page.locator('[data-testid="kpi-tile-receivables"]:visible');
  await expect(receivablesTile).toBeVisible({ timeout: 15_000 });
  await receivablesTile.click();

  // goOutstanding() navigates away from Dashboard entirely — confirmed by a real
  // party row rendering (the same testid ledger-download.spec.ts drills into).
  await expect(page.locator('[data-testid="party-row-name"]:visible').first()).toBeVisible({ timeout: 15_000 });
});
