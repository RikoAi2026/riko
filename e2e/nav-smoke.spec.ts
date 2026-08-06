import { test, expect, devices } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Nav smoke — the desktop sidebar and mobile bottom-nav are two
   genuinely separate DOM trees (sidebar.tsx / bottom-nav.tsx), not a
   CSS-hidden duplicate of one component (per the survey that also found
   their labels can DIFFER for the same screen — Inventory/Stock,
   Bank Recon/Bank). This only exercises screens whose desktop sidebar
   label is confirmed to match what's actually reachable per viewport;
   it does not attempt every one of the 19 sections.

   Each screen is confirmed landed-on via a real, screen-specific
   element — not just "a click didn't throw".

   Every wait here is 30s, not the 15s these started at: this test hops
   across six screens in one go, and each one does its OWN live fetch
   against the real dev database on arrival (no mocks anywhere). 15s
   undercut playwright.config.ts's own 45s expect default — set there
   deliberately because "an agent run legitimately takes up to ~30s" —
   so a merely-slow-but-correct screen read as a failure. Two separate
   real runs failed here on different screens (Dashboard, then AR/AP)
   while both passed alone, which is latency, not a broken locator.
   ═══════════════════════════════════════════════════════════════ */

const DESKTOP_SCREENS: { label: string; check: (page: import("@playwright/test").Page) => Promise<void> }[] = [
  // Dashboard additionally races the real "Riko just read the books" reveal modal
  // (FirstRunReveal), which gates on the SAME live fetch as these tiles — so the
  // modal can land covering the very tiles being checked. dismissWelcomeModal's
  // standing handler clears it, but a real run showed it still retrying at 15s.
  { label: "Dashboard", check: async (page) => { await expect(page.locator('[data-testid="kpi-tile-sale"]:visible')).toBeVisible({ timeout: 30_000 }); } },
  { label: "Chat", check: async (page) => { await expect(page.getByLabel("Ask Riko a question")).toBeVisible({ timeout: 30_000 }); } },
  { label: "AR/AP", check: async (page) => { await expect(page.locator('[data-testid="party-row-name"]:visible').first()).toBeVisible({ timeout: 30_000 }); } },
  { label: "Reports", check: async (page) => { await expect(page.getByRole("heading", { name: "Reports", exact: true })).toBeVisible({ timeout: 30_000 }); } },
  { label: "Day Book", check: async (page) => { await expect(page.getByRole("heading", { name: "Day Book", exact: true })).toBeVisible({ timeout: 30_000 }); } },
  { label: "Settings", check: async (page) => { await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible({ timeout: 30_000 }); } },
];

test("desktop sidebar reaches Dashboard, Chat, AR/AP, Reports, Day Book, Settings", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);

  for (const { label, check } of DESKTOP_SCREENS) {
    await clickNav(page, label);
    await check(page);
  }
});

test("mobile bottom-nav reaches Chat and AR/AP directly; More drawer reaches Reports", async ({ browser }) => {
  const context = await browser.newContext({ ...devices["iPhone 13"] });
  const page = await context.newPage();

  await signIn(page);
  await dismissWelcomeModal(page);

  await clickNav(page, "Chat");
  await expect(page.getByLabel("Ask Riko a question")).toBeVisible({ timeout: 30_000 });

  await clickNav(page, "AR/AP");
  await expect(page.locator('[data-testid="party-row-name"]:visible').first()).toBeVisible({ timeout: 30_000 });

  // "Reports" isn't in the primary mobile rail (dev mode's bottom-nav shows
  // Today/Chat/Work/Entries/AR-AP/ICICI) — reached instead via the "More sections"
  // drawer, which shares the sidebar's exact section labels. A bare /^Reports/ name
  // match is ambiguous here: the bottom-nav's OWN "Reports"-labelled button is still
  // in the DOM (just visually covered by the drawer's overlay, not CSS-hidden), so
  // match the drawer tile's full accessible name (label + description) instead.
  await page.getByLabel("More sections").click();
  await expect(page.getByRole("heading", { name: "All sections" })).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Reports MIS, P&L, exports" }).click();
  await expect(page.getByRole("heading", { name: "Reports", exact: true })).toBeVisible({ timeout: 30_000 });

  await context.close();
});
