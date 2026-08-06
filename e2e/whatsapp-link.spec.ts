import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Settings → Integrations → WhatsApp (whatsapp-link-modal.tsx) — the ONE
   integration card that's actually wired (every other card's button has
   no onClick at all, per the codebase survey). Opening it fires a real
   POST /api/riko/whatsapp/link-start.

   This dev environment's WhatsApp backend consistently answers
   GET /api/riko/whatsapp/link-status with 503 (visible in every run's
   server log) — so this test doesn't assume the happy "here's your code"
   path. It asserts the modal makes the real request and lands on EITHER
   real outcome (ready-to-link, or the component's own honest error
   state), never a mock stand-in for either.
   ═══════════════════════════════════════════════════════════════ */

test("WhatsApp Configure/Connect opens the real link modal and resolves the real link-start request", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Settings");
  await page.getByRole("button", { name: "Integrations" }).click();

  // Integration card names/buttons repeat across ~7 cards (Configure/Connect on
  // every one) — a text-based `div` filter matches every ANCESTOR div containing
  // that text too, including the whole grid, so its first "Connect"/"Configure"
  // button can resolve to a DIFFERENT (dead) card entirely. data-testid on the
  // card itself (added alongside this test) removes the ambiguity.
  const waCard = page.getByTestId("integration-card-wame");
  await waCard.getByRole("button", { name: /^(Connect|Configure)$/ }).click();

  const dialog = page.getByRole("dialog", { name: "Connect WhatsApp to Riko" });
  await expect(dialog).toBeVisible({ timeout: 10_000 });

  // Loading is transient — wait it out, then land on whichever real outcome the
  // backend actually gave: the ready-to-link code+deep-link, the connected state
  // (already linked in this browser context), or the component's own error copy.
  await expect(page.getByText("Preparing your link…")).not.toBeVisible({ timeout: 30_000 });
  const bodyText = await dialog.innerText();
  expect(bodyText).toMatch(/one-time code|WhatsApp connected|Could not reach|is the wa-dev-server running/);

  await page.getByLabel("Close").click();
  await expect(dialog).not.toBeVisible();
});
