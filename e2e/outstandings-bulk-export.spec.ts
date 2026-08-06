import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   AR/AP's own bulk "📤 Export" button on Payables — referenced in
   ledger-download.spec.ts's comments as the contrast case for the real
   ExportMenu download, but never directly exercised as its own test until
   now. Confirmed fake by direct source read (outstandings.tsx): its
   onClick only calls showBulkToast(`Exporting ${n} bills as MIS CSV…`) —
   a toast string, no file, no RPC.

   REAL BUG found writing this test: that toast's own JSX
   (`{bulkToast && (<motion.div>…</motion.div>)}`, ~line 2138) is placed
   INSIDE the `activeTab === "receivables"` ternary branch — it is never
   mounted while on the Payables tab. So clicking Payables' Export sets
   the toast STATE but nothing ever appears on screen: not just fake, but
   silently a complete no-op from the Payables tab specifically (the
   Receivables tab's own bulk-export buttons, which call the exact same
   showBulkToast, presumably DO show it — not verified here, out of scope
   for this test).

   Selecting a payable row is itself a real row-level onClick
   (togglePayableSelect), not a separate checkbox element.
   ═══════════════════════════════════════════════════════════════ */

test("AR/AP bulk 'Export' on selected payables is confirmed fake — no file, and its own toast never even renders on this tab", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "AR/AP");

  await page.getByRole("button", { name: "payables", exact: true }).click();

  const row = page.locator("table tbody tr").first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click(); // selects it — real local selection state

  const exportBtn = page.getByRole("button", { name: "📤 Export" });
  await expect(exportBtn).toBeVisible({ timeout: 10_000 });

  let downloadFired = false;
  page.once("download", () => { downloadFired = true; });

  await exportBtn.click();
  await page.waitForTimeout(1_000); // the toast, if it rendered anywhere, would be up by now

  expect(downloadFired).toBe(false);
  await expect(page.getByText(/Exporting \d+ bills? as MIS CSV…/)).not.toBeVisible();
});
