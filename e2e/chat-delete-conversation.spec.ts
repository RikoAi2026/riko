import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Conversation-row delete (deleteConversation in use-chat-history.ts) —
   a real, permanent removal (optimistic locally + a real DELETE call to
   the thread API), unlike chat-history.spec.ts's pin test which reverts
   itself. Only ever deletes a conversation THIS test just created —
   never touches any real pre-existing history.
   ═══════════════════════════════════════════════════════════════ */

test("deleting a conversation removes it from the real history list", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Chat");

  await page.getByRole("button", { name: "New chat" }).click();
  const input = page.getByLabel("Ask Riko a question");
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.fill("What's my current ratio?");
  await page.getByLabel("Send message").click();

  const rows = page.locator("div.group").filter({ has: page.locator('button[title="Delete chat"]') });
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  const before = await rows.count();

  const row = rows.first();
  await row.hover();
  await row.locator('button[title="Delete chat"]').click();

  await expect(rows).toHaveCount(before - 1, { timeout: 10_000 });
});
