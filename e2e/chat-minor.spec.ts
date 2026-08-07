import path from "node:path";
import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Smaller, easy-to-miss real interactions on the Chat screen — each
   verified against the actual component logic, not guessed:

   - "What Riko remembers" — real popover, backed by live dashboard/
     inventory hooks (chat-context-strip.tsx's MemoryBody), not static copy.
   - Attach → real file → a real chip renders → real remove button
     (removeAttachment) actually drops it from the composer.
   - ChatOutline ("Jump to") only mounts once a conversation has ≥4 user
     turns (chat.tsx:2952) — turns come from `messages.filter(role==='user')`,
     which updates the instant a message is SENT, before any reply arrives.
     So 4× (Send → Stop) reaches the threshold far faster than 4 full
     agent completions — this test doesn't need a single real answer to
     reach real minimum for this UI to appear.
   ═══════════════════════════════════════════════════════════════ */

test("'What Riko remembers' opens a real, live-data-backed popover", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Chat");

  const toggle = page.getByRole("button", { name: "What Riko remembers", exact: false });
  await expect(toggle).toBeVisible({ timeout: 15_000 });
  await toggle.click();

  await expect(page.getByText(/What Riko remembers about/)).toBeVisible({ timeout: 10_000 });
  // Real hook-backed content: either the live loading state, live sections, or the
  // honest "connect your books" copy for non-live mode — never nothing at all.
  await expect(
    page.getByText(/Checking your live books|Prefers|Connect your Tally/),
  ).toBeVisible({ timeout: 30_000 });

  await page.mouse.click(10, 10); // click-away closes it (no explicit close button)
  await expect(page.getByText(/What Riko remembers about/)).not.toBeVisible();
});

test("attaching a real file shows a real chip; Remove really drops it", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Chat");
  await page.getByRole("button", { name: "New chat" }).click();

  await page.getByLabel("Add a file or connect a source").click();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: /Upload from device/ }).click(),
  ]);
  await chooser.setFiles(path.join(__dirname, "fixtures", "sample-attachment.csv"));

  const removeBtn = page.getByLabel("Remove sample-attachment.csv");
  await expect(removeBtn).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("sample-attachment.csv")).toBeVisible();

  await removeBtn.click();
  await expect(page.getByText("sample-attachment.csv")).not.toBeVisible();
});

test("ChatOutline 'Jump to' appears after 4 real user turns and jumps to the right one", async ({ page }) => {
  test.setTimeout(280_000); // 4× (send → stop → revert) — the revert alone can take ~45s each (widened from chat-stop.spec.ts's single-turn 35s after a real run's 4th revert exceeded it under cumulative backend load)

  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Chat");
  await page.getByRole("button", { name: "New chat" }).click();

  const input = page.getByLabel("Ask Riko a question");
  const sendBtn = page.getByLabel("Send message");
  const stopBtn = page.getByLabel("Stop");
  const questions = ["What's my cash position?", "Who owes me the most?", "What's my burn rate?", "Show me last month's sales"];

  for (const q of questions) {
    await expect(input).toBeVisible({ timeout: 15_000 });
    await input.fill(q);
    await sendBtn.click();
    await expect(stopBtn).toBeVisible({ timeout: 10_000 });
    await stopBtn.click();
    // 45s not 35s (chat-stop.spec.ts's single-turn baseline): a real run's 4th revert
    // in this loop exceeded 35s once, plausibly cumulative backend load from four
    // Send→Stop cycles hitting the same riko-agent instance in quick succession.
    await expect(sendBtn).toBeVisible({ timeout: 45_000 });
  }

  const jumpBtn = page.getByLabel("Jump to a question in this conversation");
  await expect(jumpBtn).toBeVisible({ timeout: 10_000 });
  await expect(jumpBtn).toContainText("4");
  await jumpBtn.click();

  await expect(page.getByText("In this conversation")).toBeVisible();
  // The history rail's OWN conversation row can carry this exact question as its
  // auto-derived title, so a bare text/name match is ambiguous (a real strict-mode
  // violation hit here). The outline's own item is uniquely identified by its
  // leading zero-padded index ("01", "02", …) — chat.tsx's `String(i+1).padStart(2,"0")`.
  const firstItem = page.getByRole("button", { name: /^01/ });
  await expect(firstItem).toBeVisible();
  await firstItem.click();

  // Jumping scrolls the thread to that turn's DOM node — the outline menu itself closes.
  await expect(page.getByText("In this conversation")).not.toBeVisible();
});
