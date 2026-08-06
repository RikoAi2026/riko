import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Chat's "+" attach menu (chat.tsx) — 4 items, a genuine real/fake
   split found during the survey:
     - "Upload from device" → REAL, triggers the native file chooser
     - "Upload a batch"     → REAL open of BatchUploadTray (the tray's
       own content is a static mock per its file header comment, but
       the OPEN itself is a real event-driven UI action, not a toast)
     - "Connect Google Drive" / "Browse Tally documents" → FAKE, both
       self-labelled "Demo" in the UI and just fire a toast, no action
   ═══════════════════════════════════════════════════════════════ */

async function openAttachMenu(page: import("@playwright/test").Page) {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Chat");
  await page.getByRole("button", { name: "New chat" }).click();
  await page.getByLabel("Add a file or connect a source").click();
}

test("'Upload from device' opens a real native file chooser", async ({ page }) => {
  await openAttachMenu(page);

  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: /Upload from device/ }).click(),
  ]);
  expect(chooser.isMultiple()).toBe(true);
});

test("'Upload a batch' opens a real tray, not a toast", async ({ page }) => {
  await openAttachMenu(page);

  await page.getByRole("button", { name: /Upload a batch/ }).click();
  await expect(page.getByRole("heading", { name: /Batch upload/ })).toBeVisible({ timeout: 10_000 });
  await page.getByLabel("Close").click();
  await expect(page.getByRole("heading", { name: /Batch upload/ })).not.toBeVisible();
});

test("'Connect Google Drive' and 'Browse Tally documents' are fake — Demo-badged, toast only", async ({ page }) => {
  await openAttachMenu(page);

  await expect(page.getByRole("button", { name: /Connect Google Drive/ })).toContainText("Demo");
  await page.getByRole("button", { name: /Connect Google Drive/ }).click();
  await expect(page.getByText("Google Drive connects in Settings — demo only")).toBeVisible({ timeout: 5_000 });

  await page.getByLabel("Add a file or connect a source").click();
  await expect(page.getByRole("button", { name: /Browse Tally documents/ })).toContainText("Demo");
  await page.getByRole("button", { name: /Browse Tally documents/ }).click();
  await expect(page.getByText("Riko reads Tally today — write-back is a labelled preview")).toBeVisible({ timeout: 5_000 });
});
