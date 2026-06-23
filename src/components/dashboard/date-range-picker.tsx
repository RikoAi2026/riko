"use client";

/* ═══════════════════════════════════════════════════════════════
   DashboardDateRange — the dashboard reporting-window control.

   Replaces the old "Latest 12 months / FY" <select>. Defaults to the
   CURRENT financial year (India: Apr 1 – Mar 31), with presets (this
   month, last month, this/any quarter, this/any FY, all time, custom
   dates) and ‹ › steppers that move the window one unit at a time.

   It only PRODUCES a {label, from, to} window and calls onPick — the
   dashboard store (setDashboardPeriod) does the re-fetch + re-render,
   keyed by the label (so each distinct window is cached). Pure UI.
   ═══════════════════════════════════════════════════════════════ */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, CalendarDays, Check } from "lucide-react";
import type { DashboardPeriod } from "@/lib/dashboard-live";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** FY (Apr–Mar) start-year for a date: Apr+ → this year, Jan–Mar → last year. */
const fyStartOf = (d: Date) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);
const fyTag = (y: number) => `FY ${y}-${String(y + 1).slice(2)}`;

type Mode = "month" | "quarter" | "fy" | "all" | "custom";

function monthPeriod(d: Date): DashboardPeriod {
  const y = d.getFullYear(), m = d.getMonth();
  return { label: `${MON[m]} ${y}`, from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) };
}
/** q = 1..4 within FY: Q1 Apr–Jun · Q2 Jul–Sep · Q3 Oct–Dec · Q4 Jan–Mar(next). */
function quarterPeriod(fyStart: number, q: number): DashboardPeriod {
  const startMonthAbs = 3 + (q - 1) * 3; // 3=Apr … 12=Jan(next yr)
  const sy = fyStart + Math.floor(startMonthAbs / 12);
  const sm = startMonthAbs % 12;
  return {
    label: `Q${q} ${fyTag(fyStart)}`,
    from: iso(new Date(sy, sm, 1)),
    to: iso(new Date(sy, sm + 3, 0)),
  };
}
function quarterOf(d: Date): { fyStart: number; q: number } {
  const rel = (d.getMonth() - 3 + 12) % 12; // Apr=0 … Mar=11
  return { fyStart: fyStartOf(d), q: Math.floor(rel / 3) + 1 };
}
function fyPeriod(fyStart: number): DashboardPeriod {
  return { label: fyTag(fyStart), from: `${fyStart}-04-01`, to: `${fyStart + 1}-03-31` };
}
const ALL_TIME: DashboardPeriod = { label: "All time", from: "2000-04-01", to: `${new Date().getFullYear() + 1}-03-31` };

function periodFor(mode: Mode, ref: Date, custom: { from: string; to: string }): DashboardPeriod {
  if (mode === "month") return monthPeriod(ref);
  if (mode === "quarter") { const { fyStart, q } = quarterOf(ref); return quarterPeriod(fyStart, q); }
  if (mode === "fy") return fyPeriod(fyStartOf(ref));
  if (mode === "all") return ALL_TIME;
  return { label: `${custom.from} → ${custom.to}`, from: custom.from, to: custom.to };
}

interface Props {
  periods: DashboardPeriod[]; // FY options present in the books (newest first)
  onPick: (p: DashboardPeriod) => void;
  /** Seed the control to a specific window (used by the drill sheet so it
      opens on the same window the tile was scoped to). Starts in custom mode. */
  seed?: DashboardPeriod;
}

export function DashboardDateRange({ periods, onPick, seed }: Props) {
  // FY years present in the books, newest first; default = the latest (the
  // "current" FY for this company's data, so the default window has data).
  const fyYears = useMemo(
    () =>
      periods
        .map((p) => (p.label.startsWith("FY ") ? Number(p.from.slice(0, 4)) : null))
        .filter((y): y is number => y !== null)
        .sort((a, b) => b - a),
    [periods],
  );
  const defaultFy = fyYears[0] ?? fyStartOf(new Date());

  const [mode, setMode] = useState<Mode>(seed ? "custom" : "fy");
  const [ref, setRef] = useState<Date>(() => new Date(defaultFy, 6, 1)); // mid-FY anchor
  const [custom, setCustom] = useState(seed ? { from: seed.from, to: seed.to } : { from: `${defaultFy}-04-01`, to: `${defaultFy + 1}-03-31` });
  const [openMenu, setOpenMenu] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const current = periodFor(mode, ref, custom);

  // Push the window up to the dashboard store whenever it changes (incl. on
  // mount → this is what makes "default = current FY" take effect).
  const lastSent = useRef<string>("");
  useEffect(() => {
    if (current.label !== lastSent.current) {
      lastSent.current = current.label;
      onPick(current);
    }
  }, [current.label, current.from, current.to, onPick]);

  // close the menu on outside click
  useEffect(() => {
    if (!openMenu) return;
    const h = (e: MouseEvent) => { if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpenMenu(false); };
    window.addEventListener("mousedown", h);
    return () => window.removeEventListener("mousedown", h);
  }, [openMenu]);

  const canStep = mode === "month" || mode === "quarter" || mode === "fy";
  const step = (dir: 1 | -1) => {
    const d = new Date(ref);
    if (mode === "month") d.setMonth(d.getMonth() + dir);
    else if (mode === "quarter") d.setMonth(d.getMonth() + 3 * dir);
    else if (mode === "fy") d.setFullYear(d.getFullYear() + dir);
    setRef(d);
  };
  const pickMode = (m: Mode, r?: Date) => { setMode(m); if (r) setRef(r); setOpenMenu(false); };

  const now = new Date();
  const presetBtn = (label: string, onClick: () => void, active: boolean) => (
    <button
      key={label}
      onClick={onClick}
      className="flex items-center justify-between gap-2 w-full text-left text-[12px] px-2.5 py-1.5 rounded-md cursor-pointer"
      style={{ background: active ? "color-mix(in srgb, var(--green) 14%, transparent)" : "transparent", color: active ? "var(--green)" : "var(--text-2)" }}
    >
      {label}{active ? <Check size={12} /> : null}
    </button>
  );

  return (
    <div ref={wrapRef} className="relative flex items-center gap-1 flex-shrink-0">
      <button
        onClick={() => step(-1)} disabled={!canStep}
        className="p-1 rounded-md cursor-pointer disabled:opacity-30"
        style={{ border: "1px solid var(--border)", color: "var(--text-3)" }}
        aria-label="Previous period" title="Previous period"
      >
        <ChevronLeft size={14} />
      </button>

      <button
        onClick={() => setOpenMenu((v) => !v)}
        className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer min-w-[140px] justify-center"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-1)" }}
        title="Reporting window — re-scopes Sale, Purchase, P&L and the charts"
      >
        <CalendarDays size={12} style={{ color: "var(--text-4)" }} />
        {current.label}
      </button>

      <button
        onClick={() => step(1)} disabled={!canStep}
        className="p-1 rounded-md cursor-pointer disabled:opacity-30"
        style={{ border: "1px solid var(--border)", color: "var(--text-3)" }}
        aria-label="Next period" title="Next period"
      >
        <ChevronRight size={14} />
      </button>

      {openMenu && (
        <div
          className="absolute right-0 top-full mt-1.5 z-50 rounded-lg p-1.5 w-60"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 16px 40px rgba(0,0,0,0.4)" }}
        >
          {presetBtn("This month", () => pickMode("month", new Date()), mode === "month" && monthPeriod(ref).label === monthPeriod(now).label)}
          {presetBtn("Last month", () => pickMode("month", new Date(now.getFullYear(), now.getMonth() - 1, 1)), false)}
          {presetBtn("This quarter", () => pickMode("quarter", new Date()), mode === "quarter" && quarterOf(ref).q === quarterOf(now).q && quarterOf(ref).fyStart === quarterOf(now).fyStart)}
          {presetBtn("This financial year", () => pickMode("fy", new Date(fyStartOf(now), 6, 1)), mode === "fy" && fyStartOf(ref) === fyStartOf(now))}
          {presetBtn("All time", () => pickMode("all"), mode === "all")}

          {fyYears.length > 0 && (
            <>
              <div className="text-[12px] uppercase tracking-wider font-semibold px-2.5 pt-2 pb-1" style={{ color: "var(--text-4)" }}>Financial years</div>
              <div className="max-h-40 overflow-y-auto">
                {fyYears.map((y) => presetBtn(fyTag(y), () => pickMode("fy", new Date(y, 6, 1)), mode === "fy" && fyStartOf(ref) === y))}
              </div>
            </>
          )}

          <div className="text-[12px] uppercase tracking-wider font-semibold px-2.5 pt-2 pb-1" style={{ color: "var(--text-4)" }}>Custom dates</div>
          <div className="flex items-center gap-1.5 px-2 pb-1.5">
            <input type="date" value={custom.from} max={custom.to}
              onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
              className="flex-1 text-[12px] px-1.5 py-1 rounded-md min-w-0"
              style={{ background: "var(--bg-primary)", color: "var(--text-1)", border: "1px solid var(--border)" }} />
            <span className="text-[12px]" style={{ color: "var(--text-4)" }}>→</span>
            <input type="date" value={custom.to} min={custom.from}
              onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
              className="flex-1 text-[12px] px-1.5 py-1 rounded-md min-w-0"
              style={{ background: "var(--bg-primary)", color: "var(--text-1)", border: "1px solid var(--border)" }} />
          </div>
          <button
            onClick={() => { if (custom.from && custom.to) { setMode("custom"); setOpenMenu(false); } }}
            className="w-full text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer"
            style={{ background: "var(--green)", color: "#052E16" }}
          >
            Apply custom range
          </button>
        </div>
      )}
    </div>
  );
}
