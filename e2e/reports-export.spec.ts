import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Reports' own ExportMenu (src/components/reports/ExportMenu.tsx) — the
   SAME shared component ledger-download.spec.ts exercises via AR/AP's
   Party 360 → Ledger tab, but reached directly here on the default
   report (Profit & Loss). Deliberately a contrast case: AR/AP's OWN bulk
   "📤 Export" button is fake (showBulkToast() only); this one is fully
   real — Excel/PDF produce genuine files, and Share opens a genuine
   wa.me deep link (built from a real jsPDF blob via shareReportOnWhatsapp
   in report-export.ts), not a toast.
   ═══════════════════════════════════════════════════════════════ */

test.beforeEach(async ({ page }) => {
  // This Chromium build's navigator.share resolves silently in headless mode instead
  // of being absent — found by a real failure where shareReportOnWhatsapp's nav.share
  // branch swallowed the share with no window.open ever firing, so the "real deep
  // link" test had nothing to wait for. Forcing it undefined here (before the app's
  // own JS ever runs, so the click handler's `typeof nav.share === "function"` check
  // sees it as missing) makes the fallback path — the one this test actually verifies
  // — deterministic. Harmless for the Excel/PDF tests, which never touch nav.share.
  await page.addInitScript(() => {
    Object.defineProperty(window.navigator, "share", { value: undefined, configurable: true });
  });
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Reports");
  // getByLabel("Report") is unreliable here — the implicit label (a <span> sibling
  // inside the same <label>, reports.tsx) doesn't compute a clean accessible name
  // across engines, and a loose match also collides with the "Reports" nav button.
  // This <select> is simply the first one rendered on the Reports screen (the report
  // picker; the period picker is a second, later control) — no testid needed.
  await expect(page.locator("select").first()).toHaveValue("profit_and_loss", { timeout: 15_000 });
});

test("Reports Download → Excel produces a real file", async ({ page }) => {
  await page.getByRole("button", { name: "Download" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Excel" }).click(),
  ]);

  expect(download.suggestedFilename()).toMatch(/\.csv$/i);
  const streamPath = await download.path();
  const fs = await import("node:fs");
  expect(fs.statSync(streamPath!).size).toBeGreaterThan(0);
});

test("Reports Download → PDF produces a real file", async ({ page }) => {
  await page.getByRole("button", { name: "Download" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "PDF" }).click(),
  ]);

  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  const streamPath = await download.path();
  const fs = await import("node:fs");
  expect(fs.statSync(streamPath!).size).toBeGreaterThan(0);
});

test("Reports Share opens a real WhatsApp deep link, not a toast", async ({ page, context }) => {
  // navigator.share isn't available in headless Chromium, so shareReportOnWhatsapp
  // falls back to window.open(wa.me/...) — a real new tab, unlike AR/AP's fake
  // bulk-export toast. If Web Share IS available in some environment, canShare
  // still requires a user gesture we've provided via the click, so either path
  // proves this is a genuine share, not a no-op.
  // Widened from an initial 10s after observing real variance under a full-suite
  // run (the click→popup latency itself is small; the delay comes from ordinary
  // backend load from whichever test ran immediately before this one).
  const [popup] = await Promise.all([
    context.waitForEvent("page", { timeout: 20_000 }),
    page.getByRole("button", { name: "Share" }).click(),
  ]);
  await popup.waitForLoadState("domcontentloaded").catch(() => {});
  // wa.me redirects straight to api.whatsapp.com/send — following that redirect is
  // itself further proof this is a real navigation, not a stub.
  expect(popup.url()).toMatch(/wa\.me|whatsapp\.com/);
  await popup.close();
});
