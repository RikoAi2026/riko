/* ═══════════════════════════════════════════════════════════════
   /api/dev/e2e-run — LOCAL-ONLY. Runs `npx playwright test` on demand from
   the /debug/e2e-results button, so testing a flow never requires opening a
   terminal. Blocks until the run finishes (tests take ~15-30s) and returns
   its pass/fail; the page then re-fetches /api/dev/e2e-results for the
   detailed breakdown from the JSON file this run just wrote.

   Runs from THIS same process, so if the site is already up (npm run
   dev:agent), Playwright's reuseExistingServer detects it and skips
   spawning a fresh stack — sidestepping the webServer-teardown hang
   entirely for this path (nothing new was spawned, so nothing to tear down).
   ═══════════════════════════════════════════════════════════════ */

import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import path from "node:path";

export const dynamic = "force-dynamic";

let running = false;

export async function POST(): Promise<NextResponse> {
  // Dev-only — never spawn a test-runner process from a deployed instance. Mirrors
  // /api/dev/send-email's own guard.
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: false, error: "Disabled in production." }, { status: 403 });
  }
  if (running) {
    return NextResponse.json({ error: "a test run is already in progress" }, { status: 409 });
  }
  running = true;
  try {
    const code = await new Promise<number>((resolve) => {
      const child = spawn("npx", ["playwright", "test"], {
        cwd: path.join(process.cwd()),
        shell: true,
        env: process.env,
      });
      let output = "";
      child.stdout.on("data", (d) => { output += d.toString(); });
      child.stderr.on("data", (d) => { output += d.toString(); });
      child.on("close", (c) => {
        console.log(`[e2e-run] exited ${c}\n${output.slice(-2000)}`); // last bit, for the terminal running Next dev
        resolve(c ?? 1);
      });
    });
    return NextResponse.json({ ok: code === 0, exitCode: code });
  } finally {
    running = false;
  }
}
