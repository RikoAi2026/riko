import { test, expect, devices } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";
import type { Page } from "@playwright/test";

/* ═══════════════════════════════════════════════════════════════
   "The download button working" — the flow: AR/AP → open a party → Ledger tab
   → Download → Excel. Real click, real generated file (a real Blob through
   ExportMenu.tsx → report-export.ts → file-download.ts's anchor-click download,
   not a mock), asserted via Playwright's actual browser download event.

   AR/AP's OWN bulk "📤 Export" button (on the Payables multi-select toolbar) is
   NOT tested here — it only calls showBulkToast(), a fake toast with no real
   file at all. This test exercises the ledger's real ExportMenu instead,
   reached by drilling into any party from AR/AP — the same component reports.tsx
   and daybook.tsx use, so this one test covers all of them.

   The party-name button has no fixed accessible name (it renders each party's own,
   arbitrary, live-data name) and no stable testid deployed everywhere this suite
   runs — so it's targeted structurally instead: it's the first <button> inside
   <tbody> on desktop (a real <table>, confirmed via outstandings.tsx — the
   checkbox cell next to it is a plain <div>, not a button, and any sortable-
   column buttons live in <thead>, excluded by scoping to tbody) or inside the
   `sm:hidden` mobile card wrapper on a narrow viewport — a genuinely different
   code path, not just a CSS-hidden duplicate of the same button. `:visible`
   plus `.first()` resolves to whichever layout is actually rendered.
   ═══════════════════════════════════════════════════════════════ */

async function openFirstPartyLedger(page: Page): Promise<void> {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "AR/AP");

  await page.locator("tbody button:visible, div.sm\\:hidden button:visible").first().click();
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await expect(page.getByRole("button", { name: "Download" })).toBeVisible({ timeout: 15_000 });
}

test("ledger Download → Excel produces a real file (desktop)", async ({ page }) => {
  await openFirstPartyLedger(page);

  await page.getByRole("button", { name: "Download" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Excel" }).click(),
  ]);

  // Real file assertions, not just "an event fired": a real name (report-export.ts's
  // exportReportXlsx names it `${slug(title)}-${slug(period)}.csv` — labelled Excel, but a
  // real CSV, per the commit that replaced the old HTML-table-as-.xls trick), and real bytes.
  expect(download.suggestedFilename()).toMatch(/\.csv$/i);
  const streamPath = await download.path();
  expect(streamPath).toBeTruthy();
  const fs = await import("node:fs");
  const stats = fs.statSync(streamPath!);
  expect(stats.size).toBeGreaterThan(0);
});

test("ledger Download → Excel works on a real mobile viewport (iPhone 13)", async ({ browser }) => {
  // A manual context here, not a config `projects` entry — this is the one flow that was
  // EXPLICITLY called out as needing per-device coverage; the chat-stop test doesn't need
  // to run twice across a device matrix. Confirmed by hand first that AR/AP's mobile layout
  // is a genuinely different render (`sm:hidden` cards), not just a scaled-down desktop table
  // — party-row-name is on both, but they are not the same DOM nodes.
  const context = await browser.newContext({ ...devices["iPhone 13"] });
  const page = await context.newPage();
  await openFirstPartyLedger(page);

  await page.getByRole("button", { name: "Download" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Excel" }).click(),
  ]);

  expect(download.suggestedFilename()).toMatch(/\.csv$/i);
  const streamPath = await download.path();
  expect(streamPath).toBeTruthy();
  const fs = await import("node:fs");
  const stats = fs.statSync(streamPath!);
  expect(stats.size).toBeGreaterThan(0);

  await context.close();
});
