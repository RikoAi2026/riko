import { defineConfig, devices } from "@playwright/test";

/* ═══════════════════════════════════════════════════════════════
   E2E config — real browser, real clicks, real chat runs. Separate from
   vitest.config.ts on purpose: Vitest tests pure functions in Node; this
   drives an actual rendered page against the running dev stack (tunnel +
   riko-agent + Next), which is why webServer below shells out to the
   exact same `npm run dev:agent` used everywhere else in this project.

   Compound chat questions can take up to ~30s (per
   AGENT-CHAT-QA-HANDOVER.md) — timeouts here are set generously so a
   real agent run isn't mistaken for a hang.

   PLAYWRIGHT_BASE_URL: set only by the GitHub Actions e2e-smoke-dev.yml job, which
   points this at the already-deployed dev box (https://dev.rikoai.in) instead of a
   local stack — that box already has its own tunnel + riko-agent + Next running, so
   there's nothing for webServer to boot and no DB/app secrets need to reach the
   runner. Unset (every local run), behavior is unchanged.
   ═══════════════════════════════════════════════════════════════ */

const REMOTE_BASE_URL = process.env.PLAYWRIGHT_BASE_URL;

// dev.rikoai.in sits behind an nginx basic-auth gate in front of the whole site
// (docs/architecture/environments.md) — separate from the app's own Cognito sign-in.
// Without this, every test hangs the full test timeout waiting for a "Sign in" button
// that can never appear, because the browser never gets past the native auth challenge
// to reach the actual app (confirmed live — see e2e-smoke-dev.yml's history). Unset
// locally/whenever both env vars aren't present.
const BASIC_AUTH =
  process.env.DEV_BASIC_AUTH_USER && process.env.DEV_BASIC_AUTH_PASS
    ? { username: process.env.DEV_BASIC_AUTH_USER, password: process.env.DEV_BASIC_AUTH_PASS }
    : undefined;

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000, // the Stop→Send revert alone can legitimately take up to ~35s (see chat-stop.spec.ts)
  expect: { timeout: 45_000 }, // an agent run legitimately takes up to ~30s
  fullyParallel: false, // one shared dev stack — parallel runs would race the same chat session
  // Multiple workers meant multiple signed-in browsers hammering the same dev-RDS
  // tunnel + single riko-agent instance at once; Dashboard's own KPI fan-out (10
  // concurrent RPCs per load) is heavy enough that under that contention its own
  // fetch timeout (founder-briefing-live.ts) tripped for real, intermittently
  // failing dashboard/settings/day-book tests that pass every time alone. One
  // worker trades wall-clock time for a stack that isn't racing itself.
  workers: 1,
  retries: 0,
  // "list" for the terminal; "json" also writes a machine-readable file that
  // /debug/e2e-results reads, so a run's outcome shows up in the actual app UI,
  // not just this terminal; "html" (open: never — we launch it ourselves via
  // `npx playwright show-report`) is one browsable page listing every test,
  // each with its own inline trace viewer — `show-trace` itself only takes a
  // single file, so this is the real way to page through every test's trace.
  reporter: [["list"], ["json", { outputFile: "e2e/.results/latest.json" }], ["html", { open: "never" }]],
  use: {
    baseURL: REMOTE_BASE_URL ?? "http://localhost:3000",
    httpCredentials: BASIC_AUTH,
    // "on", not "retain-on-failure" — a PASSING run needs a replayable record too, e.g. as
    // proof it actually exercised the real app rather than trusting a green checkmark.
    trace: "on",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // undefined when targeting a remote box — nothing to boot, it's already running there.
  webServer: REMOTE_BASE_URL
    ? undefined
    : {
        command: "npm run dev:agent",
        url: "http://localhost:3000",
        reuseExistingServer: true, // if you already have it running, use that instead of restarting
        timeout: 90_000, // tunnel + agent service + Next dev, cold, per scripts/dev-agent.sh
        stdout: "pipe",
        stderr: "pipe",
      },
});
