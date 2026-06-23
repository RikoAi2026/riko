/* ═══════════════════════════════════════════════════════════════
   EnvBadge — the dev/prod environment badge for the managed-KB console.
   Dev is the only writable environment; prod is promote-only / read-only.
   Rendered on every managed-KB surface so the operator always knows which
   environment an action targets (plan §0.3 guardrail).
   ═══════════════════════════════════════════════════════════════ */
import { ShieldCheck, Lock } from "lucide-react";

export type KbEnv = "dev" | "prod";

export function EnvBadge({ env, label }: { env: KbEnv; label?: string }) {
  const isDev = env === "dev";
  const color = isDev ? "var(--green)" : "var(--blue)";
  return (
    <span
      className="text-[10px] font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1 uppercase tracking-wide whitespace-nowrap"
      style={{ background: `color-mix(in srgb, ${color} 14%, transparent)`, color }}
    >
      {isDev ? <ShieldCheck size={11} /> : <Lock size={11} />}
      {label ?? (isDev ? "dev · writable" : "prod · read-only")}
    </span>
  );
}
