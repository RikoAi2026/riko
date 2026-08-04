/* ═══════════════════════════════════════════════════════════════
   /api/dev/e2e-results — LOCAL-ONLY. Reads the JSON file Playwright writes
   after every `npx playwright test` run (see playwright.config.ts's json
   reporter → e2e/.results/latest.json) and flattens it into the shape
   /debug/e2e-results renders. Mirrors /api/dev/send-email: dev-machine
   tooling, not something that ships or touches customer data.
   ═══════════════════════════════════════════════════════════════ */

import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";

interface PwResult {
  status: string;
  duration: number;
  error?: { message?: string };
}
interface PwTest {
  projectName: string;
  status: string;
  results: PwResult[];
}
interface PwSpec {
  title: string;
  ok: boolean;
  file: string;
  line: number;
  tests: PwTest[];
}
interface PwSuite {
  title: string;
  suites?: PwSuite[];
  specs?: PwSpec[];
}
interface PwReport {
  suites: PwSuite[];
  stats: { startTime: string; duration: number; expected: number; unexpected: number; skipped: number; flaky: number };
}

export interface E2eTestRow {
  title: string;
  file: string;
  line: number;
  project: string;
  status: string; // "passed" | "failed" | "timedOut" | "skipped" | "interrupted"
  durationMs: number;
  error?: string;
}

function flattenSpecs(suites: PwSuite[]): PwSpec[] {
  const out: PwSpec[] = [];
  for (const s of suites) {
    if (s.specs) out.push(...s.specs);
    if (s.suites) out.push(...flattenSpecs(s.suites));
  }
  return out;
}

export async function GET(): Promise<NextResponse> {
  // Dev-only, same convention as /api/dev/send-email. The results file is gitignored and
  // only ever exists on a machine that ran the tests locally, so this is low-risk either way —
  // gated anyway so a deployed instance never even attempts the file read.
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Disabled in production." }, { status: 403 });
  }
  const filePath = path.join(process.cwd(), "e2e", ".results", "latest.json");
  let raw: string;
  try {
    raw = await readFile(filePath, "utf-8");
  } catch {
    return NextResponse.json(
      { error: "no results yet — run `npx playwright test` first", code: "not_found" },
      { status: 404 },
    );
  }

  let report: PwReport;
  try {
    report = JSON.parse(raw) as PwReport;
  } catch (e) {
    return NextResponse.json({ error: `results file is not valid JSON: ${(e as Error).message}` }, { status: 500 });
  }

  const rows: E2eTestRow[] = [];
  for (const spec of flattenSpecs(report.suites ?? [])) {
    for (const test of spec.tests) {
      const last = test.results[test.results.length - 1];
      rows.push({
        title: spec.title,
        file: spec.file,
        line: spec.line,
        project: test.projectName,
        status: last?.status ?? test.status,
        durationMs: last?.duration ?? 0,
        error: last?.error?.message?.replace(/\[[0-9;]*m/g, ""), // strip ANSI color codes
      });
    }
  }

  return NextResponse.json({
    startTime: report.stats?.startTime,
    // NOT report.stats.duration — that spans the whole webServer lifetime (this project's
    // webServer teardown is known to hang on Windows; see playwright.config.ts), so it reads
    // as minutes even when every test finished in seconds. Sum of actual test durations instead.
    totalDurationMs: rows.reduce((sum, r) => sum + r.durationMs, 0),
    counts: {
      passed: report.stats?.expected ?? 0,
      failed: report.stats?.unexpected ?? 0,
      skipped: report.stats?.skipped ?? 0,
      flaky: report.stats?.flaky ?? 0,
    },
    tests: rows,
  });
}
