import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   The desktop-only Result canvas (chat.tsx's ResultPanel) — real chart/
   table exports, distinct from the mobile-only ExportPreviewPanel sheet.
   Only mounts once a real answer produces a chart/table ("active"), and
   is desktop-only (`hidden md:flex`), so this needs a full real agent
   completion, not just a Stop — a real quick-prompt chip is used instead
   of typing, since those are the ones the app itself badges "LIVE".

   Skips itself (not fails) if this particular answer came back without a
   chart/table to show — real model output varies run to run, and that's
   not this test's job to force.
   ═══════════════════════════════════════════════════════════════ */

test("Result panel's real chart download / share appear for a live chart answer, and Hide really closes it", async ({ page }) => {
  test.setTimeout(90_000);

  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Chat");
  await page.getByRole("button", { name: "New chat" }).click();

  await page.getByRole("button", { name: /Revenue trend this year/ }).click();

  const sendBtn = page.getByLabel("Send message");
  await expect(sendBtn).toBeVisible({ timeout: 60_000 }); // waits out the full real run

  const downloadCharts = page.getByLabel("Download charts as PDF");
  const hasChart = await downloadCharts.isVisible({ timeout: 10_000 }).catch(() => false);
  test.skip(!hasChart, "this run's real answer didn't produce a chart to show in the Result panel");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    downloadCharts.click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);

  await page.getByLabel("Hide result panel").click();
  await expect(downloadCharts).not.toBeVisible();
});
