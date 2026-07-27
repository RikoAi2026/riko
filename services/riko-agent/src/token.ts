/* Short-lived HMAC run tokens (A9). The Next.js app mints one at run creation; the
   browser presents it to the SSE / reply / state endpoints. Stateless, signed,
   time-boxed — the service never needs Cognito/JWKS. Pure + unit-testable (pass `now`). */

import { createHmac, timingSafeEqual } from "node:crypto";

const b64url = (b: Buffer) => b.toString("base64url");

function sign(payload: string, secret: string): string {
  return b64url(createHmac("sha256", secret).update(payload).digest());
}

/** Mint a token binding runId with an absolute expiry (epoch seconds). */
export function mintRunToken(runId: string, expEpochSec: number, secret: string): string {
  const payload = b64url(Buffer.from(JSON.stringify({ r: runId, e: expEpochSec })));
  return `${payload}.${sign(payload, secret)}`;
}

/** Verify a token; returns runId if valid + unexpired, else null. */
export function verifyRunToken(
  token: string,
  secret: string,
  nowEpochSec: number = Math.floor(Date.now() / 1000),
): string | null {
  const dot = token.indexOf(".");
  if (dot < 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expect = sign(payload, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const { r, e } = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (typeof r !== "string" || typeof e !== "number") return null;
    if (nowEpochSec > e) return null;
    return r;
  } catch {
    return null;
  }
}
