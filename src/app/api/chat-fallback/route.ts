/* ═══════════════════════════════════════════════════════════════
   /api/chat-fallback — server-side proxy to the external fallback
   chat API (a teammate's DeepSeek-over-Tally endpoint).

   This is the LAST-RESORT answer path: when the brain's planner can't
   map a question to any tool, the client hands the standalone question
   here and prints whatever string this returns, verbatim.

   Why a proxy (same reasons as /api/riko/[...path]):
   - the bearer token stays server-side, never shipped to the client;
   - the upstream is plain HTTP (http://3.6.36.123/…), which a browser on
     an HTTPS page would refuse to call (mixed content) — the server can.

   Runs in every mode (dev and live). The brain hands the standalone
   question here whenever the planner can't map it to any tool.

   Config:
     RIKO_FALLBACK_API_URL    upstream endpoint
     RIKO_FALLBACK_API_TOKEN  bearer token

   ⚠️ URL and TOKEN are a MATCHED PAIR — each upstream rejects the other's key
   with 401 (verified 2026-07-28). There are two upstreams on the same box, and
   they read DIFFERENT databases:
     /chattest/api/chat  + tally_…      → the DEV/test database
     /chatprod/api/chat  + tallyprod_…  → the PROD database
   The URL therefore defaults PER MODE (below), because a single default cannot
   be right for both boxes: the previous /chattest-for-everyone default meant an
   unconfigured CLIENT box answered live customers out of the dev database —
   which, for a real prod company id, confidently reported "your books are
   empty". The token has no default at all, so a misconfigured box fails closed
   (503) and the brain falls back to its own honest decline.
   ═══════════════════════════════════════════════════════════════ */

import { NextRequest, NextResponse } from "next/server";
import { IS_CLIENT_MODE } from "@/lib/feature-flags";

export const dynamic = "force-dynamic";

/* Per-mode default so neither box can read the other's database (see above).
   RIKO_FALLBACK_API_URL overrides either way. */
const FALLBACK_URL =
  process.env.RIKO_FALLBACK_API_URL?.trim() ||
  (IS_CLIENT_MODE
    ? "http://3.6.36.123/chatprod/api/chat"    // client box → PROD data
    : "http://3.6.36.123/chattest/api/chat");  // dev / local → test data

/* NO hardcoded default (see docs/architecture/agent-loop.md — no default company). A live bearer token used to sit here as a
   fallback literal, which means it is in git history — it must be ROTATED upstream, not just
   deleted from source. With it unset we return a clean 503 rather than sending a stale
   bearer that would 401 anyway. Provision via RIKO_FALLBACK_API_TOKEN (Secrets Manager). */
const FALLBACK_TOKEN = process.env.RIKO_FALLBACK_API_TOKEN?.trim() || "";

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { question?: unknown; company?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  const question = typeof body.question === "string" ? body.question.trim() : "";
  const company = body.company == null ? "" : String(body.company);
  if (!question) {
    return NextResponse.json({ error: "question is required" }, { status: 400 });
  }

  // Unconfigured → say so plainly. The caller already treats a non-200 as "no fallback
  // answer", so this degrades exactly like an upstream outage rather than 401-ing.
  // The token must match FALLBACK_URL's upstream, or that upstream 401s.
  if (!FALLBACK_TOKEN) {
    return NextResponse.json(
      { error: "fallback not configured (RIKO_FALLBACK_API_TOKEN unset)" },
      { status: 503 },
    );
  }

  // Give the upstream a generous window (its own model call is slow) but never
  // hang the answer path forever.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const upstream = await fetch(FALLBACK_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${FALLBACK_TOKEN}`,
      },
      body: JSON.stringify({ question, company, model: "deepseek" }),
      signal: ctrl.signal,
    });
    const raw = (await upstream.text()).trim();
    if (!upstream.ok || !raw) {
      return NextResponse.json(
        { error: `fallback upstream ${upstream.status}` },
        { status: 502 },
      );
    }
    // The upstream returns JSON like {"answer":"…","model":"deepseek",…}. Pull out
    // the answer text; if a given response is a bare string instead, pass it through.
    let answer = raw;
    try {
      const parsed = JSON.parse(raw) as { answer?: unknown };
      if (typeof parsed?.answer === "string" && parsed.answer.trim()) {
        answer = parsed.answer.trim();
      }
    } catch {
      /* not JSON — treat the whole body as the answer string */
    }
    return NextResponse.json({ answer });
  } catch (e) {
    const reason = e instanceof Error && e.name === "AbortError" ? "timeout" : "unreachable";
    return NextResponse.json({ error: `fallback ${reason}` }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}
