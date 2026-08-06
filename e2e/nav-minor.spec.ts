import { test, expect, devices } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   MoreDrawer's own close button (mobile) — nav-smoke.spec.ts already
   proves the drawer's tiles navigate correctly; this covers the ✕ itself,
   which nav-smoke never needs to touch (it always navigates away instead).

   NOTE: the desktop sidebar's "More/Less" toggle (sidebar.tsx:270) is real
   code but is NOT rendered in this environment right now — it lives behind
   `{!WIP_TABS_HIDDEN && (...)}`, and WIP_TABS_HIDDEN is true here (the dev
   box currently mirrors the client's "merge freeze" lean nav layout, per
   feature-flags.ts's HIDE_WIP_TABS_ON_DEV, default true). Confirmed by
   reading the flag, not assumed — deliberately not testing dead-in-this-env
   code; if the freeze lifts, that's a real gap worth filling then.
   ═══════════════════════════════════════════════════════════════ */

test("MoreDrawer's own Close button dismisses it without navigating", async ({ browser }) => {
  const context = await browser.newContext({ ...devices["iPhone 13"] });
  const page = await context.newPage();

  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Chat");
  await expect(page.getByLabel("Ask Riko a question")).toBeVisible({ timeout: 15_000 });

  await page.getByLabel("More sections").click();
  await expect(page.getByRole("heading", { name: "All sections" })).toBeVisible({ timeout: 10_000 });

  await page.getByLabel("Close").click();
  await expect(page.getByRole("heading", { name: "All sections" })).not.toBeVisible();
  // Still on Chat — the drawer's own close is a pure dismiss, not a stray navigation.
  await expect(page.getByLabel("Ask Riko a question")).toBeVisible();

  await context.close();
});
