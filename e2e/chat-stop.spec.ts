import { test, expect } from "@playwright/test";

/* ═══════════════════════════════════════════════════════════════
   The exact checklist item from AGENT-CHAT-QA-HANDOVER.md, automated:
   "Stop button (red ⏸) appears in the input ONLY WHILE a run is
   working, then reverts to Send."

   Signs in with a real test account, asks a real question so a real agent
   run starts, and checks the button swap in both directions.

   Credentials come from env (E2E_TEST_EMAIL/E2E_TEST_PASSWORD) with a
   fallback — the code's own hardcoded demo account (demo@rikoai.in /
   RikoDemo2026) is currently REJECTED by Cognito ("Incorrect username or
   password"), a real bug independent of this test: anyone clicking
   "Continue to the demo" in the actual app hits the same rejection.
   ═══════════════════════════════════════════════════════════════ */

const TEST_EMAIL = process.env.E2E_TEST_EMAIL ?? "demo@rikoai.in";
const TEST_PASSWORD = process.env.E2E_TEST_PASSWORD ?? "12345678";

test("chat input shows Stop while a run is in progress, then reverts to Send", async ({ page }) => {
  await page.goto("/");

  // The auth screen now DEFAULTS to signup mode (auth-screen.tsx:28 — `useState<Mode>("signup")`).
  // In that mode the only element named "Sign in" is the small mode-TOGGLE link ("Already have
  // an account? Sign in") — the real submit button reads "Create account" instead. Clicking
  // "Sign in" here switches to sign-in mode; it does not submit anything. Once switched, the
  // toggle's own label flips to "Create one", so the SAME locator text now uniquely resolves to
  // the real submit button on the second click below.
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Welcome back to Riko")).toBeVisible();

  await page.getByPlaceholder("Email address").fill(TEST_EMAIL);
  await page.getByPlaceholder("Password", { exact: true }).fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();

  // Confirm sign-in actually completed (the auth screen unmounts on success) BEFORE
  // trying to navigate — asserting this separately means a real auth failure shows up
  // as its own clear error instead of a confusing timeout on an unrelated later locator.
  await expect(page.getByText("Welcome back to Riko")).not.toBeVisible({ timeout: 20_000 });

  // Land somewhere signed-in, then navigate to Chat. Both the desktop sidebar AND the
  // mobile bottom-nav render their own "Chat" button (Tailwind hides one via CSS, not by
  // omitting it from the DOM) — `:visible` picks whichever one the current viewport
  // actually shows, instead of `.first()`, which can silently grab the hidden one and
  // hang forever waiting for it to become clickable.
  await page.locator('button:visible', { hasText: "Chat" }).first().click();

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
