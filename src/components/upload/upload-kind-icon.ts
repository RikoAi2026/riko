/* ═══════════════════════════════════════════════════════════════
   UPLOAD_KIND_ICON — Lucide icon per upload kind.

   Lives UI-side (not in data.ts) so the data module stays pure with
   no React/lucide imports — same split we use for voucher-type and
   AgentInResidence icons. Per the app-wide icon rule (CLAUDE.md): Lucide, never emoji.
   ═══════════════════════════════════════════════════════════════ */

import {
  type LucideIcon,
  Receipt,
  FileText,
  Landmark,
  FileSpreadsheet,
  ClipboardList,
  PackageCheck,
  Wallet,
  Camera,
} from "lucide-react";
import type { UploadKind } from "@/lib/data";

export const UPLOAD_KIND_ICON: Record<UploadKind, LucideIcon> = {
  bill: Receipt,
  invoice: FileText,
  "bank-statement": Landmark,
  "batch-sales": FileSpreadsheet,
  "batch-purchase": FileSpreadsheet,
  "batch-receipt": FileSpreadsheet,
  "batch-expense": FileSpreadsheet,
  "batch-inventory": FileSpreadsheet,
  "purchase-order": ClipboardList,
  "gr-note": PackageCheck,
  "salary-slip": Wallet,
  "scanned-bill-photo": Camera,
};
