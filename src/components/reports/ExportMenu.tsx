"use client";

/* ═══════════════════════════════════════════════════════════════
   ExportMenu — the ONE shared export toolbar for every Report.

   Two compact icon buttons replace the old 3-button toolbar:
     • Download → popover with Excel (.xls) + PDF (jsPDF, A4)
     • Share    → popover with WhatsApp (deep link) + More… (native share)

   Each popover is a small absolute-positioned menu; tap-outside or
   selecting an option closes it. Mobile-friendly: ≥40px tap targets,
   ≥12px text. Used by both reports.tsx (ReportToolbar) and the inline
   LedgerStatementView.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef, useState } from "react";
import { Download, Share2, FileSpreadsheet, FileText, MessageCircle, MoreHorizontal } from "lucide-react";
import { exportReportXlsx, exportReportPdf, shareReport, type ReportDoc } from "@/lib/report-export";

const btn = {
  background: "var(--bg-surface, #fff)",
  border: "1px solid var(--border, #e5e7eb)",
  color: "var(--text-2, #374151)",
} as const;

const itemCls =
  "flex items-center gap-2 w-full text-left text-xs font-medium px-3 py-2.5 rounded-md cursor-pointer hover:bg-gray-50";

export function ExportMenu({ doc }: { doc: ReportDoc }) {
  const [open, setOpen] = useState<"download" | "share" | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener("mousedown", h);
    return () => window.removeEventListener("mousedown", h);
  }, [open]);

  const close = () => setOpen(null);

  // WhatsApp deep link with a short text summary of the report.
  const whatsapp = () => {
    const text = `${doc.title} — ${doc.company} (${doc.periodLabel})`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
    close();
  };

  return (
    <div ref={wrapRef} className="flex items-center gap-2">
      {/* Download */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => (o === "download" ? null : "download"))}
          aria-haspopup="menu"
          aria-expanded={open === "download"}
          className="flex items-center gap-1.5 text-xs font-semibold px-3 rounded-lg cursor-pointer"
          style={{ ...btn, minHeight: 40 }}
        >
          <Download size={14} /> Download
        </button>
        {open === "download" && (
          <div
            role="menu"
            className="absolute left-0 top-full mt-1.5 z-50 rounded-lg p-1 w-40"
            style={{ background: "var(--bg-surface, #fff)", border: "1px solid var(--border, #e5e7eb)", boxShadow: "0 12px 32px rgba(0,0,0,0.18)" }}
          >
            <button role="menuitem" className={itemCls} style={{ color: "#374151" }} onClick={() => { exportReportXlsx(doc); close(); }}>
              <FileSpreadsheet size={14} style={{ color: "#16a34a" }} /> Excel
            </button>
            <button role="menuitem" className={itemCls} style={{ color: "#374151" }} onClick={() => { void exportReportPdf(doc); close(); }}>
              <FileText size={14} style={{ color: "#dc2626" }} /> PDF
            </button>
          </div>
        )}
      </div>

      {/* Share */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => (o === "share" ? null : "share"))}
          aria-haspopup="menu"
          aria-expanded={open === "share"}
          className="flex items-center gap-1.5 text-xs font-semibold px-3 rounded-lg cursor-pointer"
          style={{ background: "#fff", border: "1px solid #bbf7d0", color: "#16a34a", minHeight: 40 }}
        >
          <Share2 size={14} /> Share
        </button>
        {open === "share" && (
          <div
            role="menu"
            className="absolute left-0 top-full mt-1.5 z-50 rounded-lg p-1 w-40"
            style={{ background: "var(--bg-surface, #fff)", border: "1px solid var(--border, #e5e7eb)", boxShadow: "0 12px 32px rgba(0,0,0,0.18)" }}
          >
            <button role="menuitem" className={itemCls} style={{ color: "#374151" }} onClick={whatsapp}>
              <MessageCircle size={14} style={{ color: "#22c55e" }} /> WhatsApp
            </button>
            <button role="menuitem" className={itemCls} style={{ color: "#374151" }} onClick={() => { void shareReport(doc); close(); }}>
              <MoreHorizontal size={14} style={{ color: "#6b7280" }} /> More…
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
