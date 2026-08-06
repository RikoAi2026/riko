import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Party 360's AI Reminder card (AiReminderCard, party-360-drawer.tsx) —
   explicitly commented in the source as "Demo-only local state — in
   production wired to reminder_settings table", so channel/tone chips
   are real REACT STATE (real click handlers, real re-render) but not
   backend-persisted. "Send now" and "Pause until… → Apply" are pure
   toasts (showToast calls with no RPC at all) — confirmed fake, same
   as AR/AP's own bulk export button. "Preview" is the one action that
   opens something backed by real data (the party's real name/days-overdue
   passed as props into MessageTemplateModal).

   Three real states exist (STATE A/B/C in the source) depending on demo
   seed data per party — a locked party (no phone / opted out) has no
   config UI to reach at all, so this test skips itself rather than fail
   if the FIRST party happens to be locked.
   ═══════════════════════════════════════════════════════════════ */

test("AI Reminder: channel/tone chips are real state; Send now / Pause are confirmed fake; Preview is real", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "AR/AP");
  await page.locator('[data-testid="party-row-name"]:visible').first().click();

  const locked = page.getByText(/Add a mobile number above to enable reminders|permanently disabled/);
  const isLocked = await locked.isVisible({ timeout: 15_000 }).catch(() => false);
  test.skip(isLocked, "first party's reminder card is locked (no phone / opted out) in this demo seed");

  // Reach the expanded config panel — "Configure →" (STATE B, off) or the
  // collapsed "Configure" toggle (STATE C, on but collapsed) are mutually
  // exclusive, so one locator covers both.
  const configureBtn = page.getByRole("button", { name: /Configure/ });
  if (await configureBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
    await configureBtn.click();
  }

  const smsChip = page.getByRole("button", { name: "sms" });
  await expect(smsChip).toBeVisible({ timeout: 10_000 });
  const colorBefore = await smsChip.evaluate((el) => getComputedStyle(el).color);
  await smsChip.click();
  await expect
    .poll(() => smsChip.evaluate((el) => getComputedStyle(el).color))
    .not.toBe(colorBefore);
  await smsChip.click(); // revert — idempotent across repeated runs

  // Tone: the "Auto picks…" hint only shows while tone === "auto" — clicking
  // any other tone chip is a clean, textual signal that real state changed.
  await expect(page.getByText(/Auto picks/)).toBeVisible();
  await page.getByRole("button", { name: "firm", exact: true }).click();
  await expect(page.getByText(/Auto picks/)).not.toBeVisible();
  await page.getByRole("button", { name: "auto", exact: true }).click(); // revert

  // "Send now" — confirmed fake: a toast, no RPC.
  await page.getByRole("button", { name: "Send now" }).click();
  await expect(page.getByText("Reminder queued to send now")).toBeVisible({ timeout: 5_000 });

  // "Pause until… → Apply" — confirmed fake: closes the panel + toasts, saves nothing.
  await page.getByRole("button", { name: "Pause until…" }).click();
  const applyBtn = page.getByRole("button", { name: "Apply" });
  await expect(applyBtn).toBeVisible();
  await applyBtn.click();
  await expect(page.getByText("Pause applied")).toBeVisible({ timeout: 5_000 });
  await expect(applyBtn).not.toBeVisible();

  // "Preview" — real: opens with this exact party's real name.
  const partyHeading = await page.locator("h2").filter({ hasText: /.+/ }).first().innerText();
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText(partyHeading, { exact: false })).toBeVisible({ timeout: 10_000 });
  // The still-mounted Party 360 drawer has its OWN "Close" underneath — the
  // preview modal's is the one that renders last, on top (same pattern
  // fixed in party-360.spec.ts for the invoice modal).
  await page.getByRole("button", { name: "Close" }).last().click();
});
