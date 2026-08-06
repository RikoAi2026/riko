import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   The exact checklist item from AGENT-CHAT-QA-HANDOVER.md, automated:
   "Stop button (red ⏸) appears in the input ONLY WHILE a run is
   working, then reverts to Send."

   Signs in with a real test account, asks a real question so a real agent
   run starts, and checks the button swap in both directions.
   ═══════════════════════════════════════════════════════════════ */

test("chat input shows Stop while a run is in progress, then reverts to Send", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);

  await clickNav(page, "Chat");

  // Start a genuinely fresh thread. Without this, the test types into whatever conversation
  // was already active — after repeated runs that's a thread with old messages/cards still
  // mounted, and a real bug surfaced from exactly that: a Stop click that visually looked fine
  // but sent NO request to the backend at all (confirmed via the network trace — zero POST to
  // any /stop endpoint), most likely a stale ref from a leftover card clobbering the live one.
  await page.getByRole("button", { name: "New chat" }).click();

  const input = page.getByLabel("Ask Riko a question");
  await expect(input).toBeVisible({ timeout: 15_000 });

  const sendButton = page.getByLabel("Send message");
  const stopButton = page.getByLabel("Stop");

  // Before sending: Send is visible, Stop is not.
  await expect(sendButton).toBeVisible();
  await expect(stopButton).not.toBeVisible();

  await input.fill("What's my current ratio?");
  await sendButton.click();

  // While the run is in flight: Stop replaces Send.
  await expect(stopButton).toBeVisible({ timeout: 10_000 });
  await expect(sendButton).not.toBeVisible();

  await stopButton.click();

  // After stopping: reverts to Send, Stop is gone. NOT instant — Stop just flags the run
  // to abort; the loop only checks that flag between steps (server.ts's shouldStop), so the
  // UI doesn't flip back until whatever step was already in flight (a model/tool call)
  // finishes. Observed taking >10s once in testing — widened to match the ~30s a compound
  // question can legitimately take (AGENT-CHAT-QA-HANDOVER.md), not tuned to make this pass.
  await expect(sendButton).toBeVisible({ timeout: 35_000 });
  await expect(stopButton).not.toBeVisible();
});
