import { expect, type Download, type Page } from "@playwright/test";

/* ═══════════════════════════════════════════════════════════════
   Shared helpers — kept in one place so a subtle fix (like the two below)
   only has to happen once. Both were found by actually running tests
   against the real app, not written speculatively.
   ═══════════════════════════════════════════════════════════════ */

export const TEST_EMAIL = process.env.E2E_TEST_EMAIL ?? "demo@rikoai.in";
export const TEST_PASSWORD = process.env.E2E_TEST_PASSWORD ?? "12345678";

/** Sign in with a real test account. Credentials come from env with a fallback —
 *  the code's own hardcoded demo account (demo@rikoai.in / RikoDemo2026) is
 *  currently REJECTED by Cognito ("Incorrect username or password"), a real bug
 *  independent of any test: anyone clicking "Continue to the demo" in the actual
 *  app hits the same rejection. */
export async function signIn(page: Page, email = TEST_EMAIL, password = TEST_PASSWORD): Promise<void> {
  await page.goto("/");

  // The auth screen DEFAULTS to signup mode (auth-screen.tsx:28 — `useState<Mode>("signup")`).
  // In that mode the only element named "Sign in" is the small mode-TOGGLE link ("Already have
  // an account? Sign in") — the real submit button reads "Create account" instead. Clicking
  // "Sign in" here switches to sign-in mode; it does not submit anything. Once switched, the
  // toggle's own label flips to "Create one", so the SAME locator text now uniquely resolves to
  // the real submit button on the second click below.
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Welcome back to Riko")).toBeVisible();

  await page.getByPlaceholder("Email address").fill(email);
  await page.getByPlaceholder("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();

  // Confirm sign-in actually completed (the auth screen unmounts on success) BEFORE
  // trying to navigate — asserting this separately means a real auth failure shows up
  // as its own clear error instead of a confusing timeout on an unrelated later locator.
  await expect(page.getByText("Welcome back to Riko")).not.toBeVisible({ timeout: 20_000 });
}

/** A real one-time "Riko just read the books" modal (FirstRunReveal, a full-screen
 *  z-[120] overlay) gates on Dashboard's OWN live-data fetch resolving — which can
 *  finish well after sign-in, and Dashboard appears to stay mounted in the background
 *  regardless of which tab is active, so this can pop up and block a click on ANY
 *  screen, not just Dashboard. A single timed check right after sign-in isn't enough:
 *  found a real run where it appeared just late enough to slip past that check, then
 *  silently ate every click for the rest of the test (test timeout, not a thrown error).
 *
 *  Installs a STANDING handler via Playwright's own addLocatorHandler — invoked
 *  automatically before actions whenever this locator is visible — instead of a
 *  hand-rolled polling loop. A hand-rolled loop running concurrently against the same
 *  page actively broke otherwise-reliable clicks (regressed several previously-green
 *  tests to full timeouts) by fighting the action pipeline for the same page; this is
 *  the mechanism Playwright ships for exactly this "recurring overlay" case. */
export async function dismissWelcomeModal(page: Page): Promise<void> {
  await page.addLocatorHandler(
    page.getByRole("button", { name: "See your dashboard" }),
    async (locator) => {
      await locator.click().catch(() => {});
    },
  );
}

/** Both the desktop sidebar AND the mobile bottom-nav render their own copy of every
 *  nav button (Tailwind hides one via CSS, not by omitting it from the DOM) — `:visible`
 *  picks whichever the current viewport actually shows, instead of `.first()`, which can
 *  silently grab the hidden one and hang forever waiting for it to become clickable. */
export async function clickNav(page: Page, label: string): Promise<void> {
  await page.locator("button:visible", { hasText: label }).first().click();
}

/** Reads back a real downloaded file and asserts it's a genuine, non-trivial CSV —
 *  not just "some bytes survived download" (a corrupted-but-non-empty file would
 *  still pass a bare size-greater-than-zero check). Doesn't assume a strict
 *  header-row-first table: report-export.ts's docCsv leads with single-column
 *  title/meta lines before any real tabular data, so this checks for enough real
 *  lines overall AND at least one genuinely multi-column (comma-separated) row
 *  somewhere in the file, wherever it lands. */
export async function assertRealCsv(download: Download): Promise<void> {
  const path = await download.path();
  expect(path).toBeTruthy();
  const fs = await import("node:fs");
  const content = fs.readFileSync(path!, "utf-8");
  const lines = content.trim().split(/\r?\n/).filter((l) => l.length > 0);
  expect(lines.length).toBeGreaterThan(2);
  expect(lines.some((l) => l.split(",").length > 1)).toBe(true);
}

/** Reads back a real downloaded file and asserts it's a structurally intact PDF —
 *  starts with the real `%PDF-` file signature and ends with `%%EOF` — not just
 *  bytes with a .pdf name. */
export async function assertRealPdf(download: Download): Promise<void> {
  const path = await download.path();
  expect(path).toBeTruthy();
  const fs = await import("node:fs");
  const buf = fs.readFileSync(path!);
  expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(buf.subarray(-32).toString("latin1")).toContain("%%EOF");
}
