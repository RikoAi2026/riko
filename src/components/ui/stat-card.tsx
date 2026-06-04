/* ═══════════════════════════════════════════════════════════════
   StatCard / StatCardRow — KPI tile used to lead deliverables and
   reconciliation surfaces with the headline numbers (Reconciled vs
   GL, a red Difference) before any table. Extracted from the inline
   pattern in bank-recon.tsx so the deliverable preview pane and the
   bank-recon screen render identical tiles.

   Ramp-informed (Addendum I): audit-grade results lead with stat
   cards + a red difference, not a wall of rows.
   ═══════════════════════════════════════════════════════════════ */

export interface StatCardData {
  label: string;
  value: string;
  /** Optional sub-caption under the value. */
  sub?: string;
  /** Top accent-bar colour (a CSS var). Defaults to text-3. */
  accent?: string;
  /** Red emphasis for the must-act tile (e.g. a non-zero Difference). */
  urgent?: boolean;
}

export function StatCard({
  label,
  value,
  sub,
  accent = "var(--text-3)",
  urgent = false,
}: StatCardData) {
  return (
    <div
      className="rounded-md overflow-hidden"
      style={{
        background: urgent
          ? "color-mix(in srgb, var(--red) 8%, var(--bg-surface))"
          : "var(--bg-surface)",
        border: `1px solid ${
          urgent
            ? "color-mix(in srgb, var(--red) 30%, transparent)"
            : "var(--border)"
        }`,
      }}
    >
      <div className="h-1" style={{ background: urgent ? "var(--red)" : accent }} />
      <div className="px-3 py-3">
        <p
          className="text-[10px] uppercase tracking-wider font-medium mb-1"
          style={{ color: "var(--text-4)" }}
        >
          {label}
        </p>
        <p
          className="text-sm font-bold tabular-nums leading-tight"
          style={{
            color: urgent ? "var(--red)" : "var(--text-1)",
            fontFamily: "'Space Grotesk', sans-serif",
          }}
        >
          {value}
        </p>
        {sub && (
          <p className="text-[10px] mt-1" style={{ color: "var(--text-4)" }}>
            {sub}
          </p>
        )}
      </div>
    </div>
  );
}

export function StatCardRow({
  cards,
  className = "",
}: {
  cards: StatCardData[];
  className?: string;
}) {
  if (cards.length === 0) return null;
  return (
    <div className={`grid grid-cols-2 md:grid-cols-4 gap-3 ${className}`}>
      {cards.map((c) => (
        <StatCard key={c.label} {...c} />
      ))}
    </div>
  );
}
