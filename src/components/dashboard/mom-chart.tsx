"use client";

/* ═══════════════════════════════════════════════════════════════
   MoMChart — a compact month-on-month bar chart for the drill sheet.
   Bars are tappable (drill into that month). Hover shows the exact
   figure. No sub-12px text (mobile-typography floor): per-bar labels
   are dropped in favour of a hover title + a range caption.
   ═══════════════════════════════════════════════════════════════ */
interface MoMPoint {
  label: string;
  value: number;
  onTap?: () => void;
}

const fmt = (v: number): string =>
  Math.abs(v) >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L` : `₹${Math.round(Math.abs(v)).toLocaleString("en-IN")}`;

export function MoMChart({ data, color = "var(--green)" }: { data: MoMPoint[]; color?: string }) {
  if (!data.length) return null;
  const max = Math.max(...data.map((d) => Math.abs(d.value)), 1);
  return (
    <div>
      <p className="text-[12px] uppercase tracking-wider font-semibold mb-1.5" style={{ color: "var(--text-4)" }}>
        Month on month
      </p>
      <div
        className="flex items-stretch gap-1 h-24 rounded-md p-2"
        style={{ border: "1px solid var(--border)", background: "var(--bg-primary)" }}
      >
        {data.map((d, i) => {
          const h = Math.max(4, Math.round((Math.abs(d.value) / max) * 72));
          return (
            <button
              key={`${d.label}-${i}`}
              onClick={d.onTap}
              disabled={!d.onTap}
              title={`${d.label}: ${fmt(d.value)}`}
              className="flex-1 flex flex-col items-stretch justify-end h-full touch-manipulation"
              style={{ cursor: d.onTap ? "pointer" : "default" }}
            >
              <span className="w-full rounded-t-sm transition-opacity hover:opacity-100" style={{ height: h, background: color, opacity: 0.8 }} />
            </button>
          );
        })}
      </div>
      <p className="text-[12px] mt-1" style={{ color: "var(--text-4)" }}>
        {data[0]?.label} → {data[data.length - 1]?.label} · tap a bar to drill that month
      </p>
    </div>
  );
}
