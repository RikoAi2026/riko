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

   DEV/LOCAL ONLY. The client (live) box is built with
   NEXT_PUBLIC_RIKO_MODE=client → IS_CLIENT_MODE, and this route then
   answers 404 so the fallback can never fire in front of a customer.
   The brain also gates the call on !IS_CLIENT_MODE; this is the belt to
   that suspenders.

   Config (all optional — the defaults are the values the teammate shared,
   so the fallback works with zero setup on dev/local):
     RIKO_FALLBACK_API_URL    upstream endpoint
     RIKO_FALLBACK_API_TOKEN  bearer token
   ═══════════════════════════════════════════════════════════════ */

import { NextRequest, NextResponse } from "next/server";
import { IS_CLIENT_MODE } from "@/lib/feature-flags";

export const dynamic = "force-dynamic";

const FALLBACK_URL =
  process.env.RIKO_FALLBACK_API_URL?.trim() || "http://3.6.36.123/chattest/api/chat";
const FALLBACK_TOKEN =
  process.env.RIKO_FALLBACK_API_TOKEN?.trim() ||
  "tally_68d5ed29064d5359cf7513d23b6511b74f4e7ab85984dc87";

export async function POST(req: NextRequest): Promise<NextResponse> {
  // Live box: the fallback is dev-only. Behave as if the route doesn't exist.
  if (IS_CLIENT_MODE) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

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
