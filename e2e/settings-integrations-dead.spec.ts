import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Settings → Integrations — confirms, per the real source
   (settings.tsx's IntegrationsTab: `onClick={intg.id === "wame" ? () =>
   setWaOpen(true) : undefined}`), that 6 of the 7 integration cards'
   Configure/Connect buttons have NO click handler at all — a literal
   `undefined` onClick, not a toast or any other fallback. Only "wame"
   (WhatsApp, covered separately in whatsapp-link.spec.ts) is wired.

   This documents real, current behaviour that a user could easily read
   as "these should do something" — worth having a test flag it if any
   of these ever DOES start doing something (or stops), since that's
   exactly the kind of change that should show up as a diff here.
   ═══════════════════════════════════════════════════════════════ */

const DEAD_INTEGRATIONS = ["tally", "infini", "msg91", "razorpay", "zoho", "hdfc"];

test("the other 6 integration cards' buttons are confirmed dead — no dialog, no toast, no navigation", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Settings");
  await page.getByRole("button", { name: "Integrations" }).click();

  // SectionCard's title renders as a plain <p>, not a heading element — getByRole
  // "heading" would never match it (a real bug hit writing this test originally).
  // The WAMe card is a stable, unique signal this tab actually rendered.
  const waCard = page.getByTestId("integration-card-wame");
  await expect(waCard).toBeVisible({ timeout: 15_000 });

  for (const id of DEAD_INTEGRATIONS) {
    const card = page.getByTestId(`integration-card-${id}`);
    await expect(card).toBeVisible({ timeout: 10_000 });
    await card.getByRole("button", { name: /^(Connect|Configure)$/ }).click();

    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.waitForTimeout(300); // let any toast animation have its moment
    await expect(page.locator('[aria-live="polite"]')).toBeEmpty();
    await expect(waCard).toBeVisible(); // still on the same screen
  }
});
