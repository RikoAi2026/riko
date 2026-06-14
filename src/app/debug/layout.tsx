"use client";

/* Gate for the internal /debug/* tools (brain, ocr, validate). In client
   mode (RIKO_MODE=client) these dev-only harnesses are hidden behind a
   "not available" wall so a client who guesses the URL can't reach them.
   In dev mode this is a transparent pass-through. One layout covers every
   /debug/* route. */

import { IS_CLIENT_MODE } from "@/lib/feature-flags";

export default function DebugLayout({ children }: { children: React.ReactNode }) {
  if (IS_CLIENT_MODE) {
    return (
      <div
        style={{
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          background: "var(--bg-primary)",
        }}
      >
        <div style={{ textAlign: "center", maxWidth: 320 }}>
          <p style={{ fontSize: 15, fontWeight: 700, color: "var(--text-1)" }}>
            Not available
          </p>
          <p style={{ fontSize: 12.5, marginTop: 6, lineHeight: 1.5, color: "var(--text-3)" }}>
            This is an internal tool and is not part of the preview.
          </p>
          <a
            href="/"
            style={{ fontSize: 12.5, color: "var(--green)", marginTop: 14, display: "inline-block", fontWeight: 600 }}
          >
            &larr; Back to Riko
          </a>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
