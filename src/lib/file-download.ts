"use client";

/* ═══════════════════════════════════════════════════════════════
   file-download — one iOS-safe way to hand a generated file to the
   user. Shared by report/ledger exports (report-export.ts) and the
   invoice PDF (daybook/sales VoucherInvoice) so the behaviour — and
   the iOS fix — lives in exactly one place.
   ═══════════════════════════════════════════════════════════════ */

import { blockIfLocked } from "./subscription-lock";

/** iOS (incl. iPadOS, which reports as MacIntel with a touch screen). */
export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1)
  );
}

/** Anchor-download a Blob. The object URL is revoked only after a long delay:
 *  iOS Safari reads the blob lazily when the user saves/shares it, so an early
 *  revoke (jsPDF's pdf.save default) leaves them with an EMPTY file. */
export function saveBlob(blob: Blob, filename: string): void {
  if (blockIfLocked()) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Deliver a generated file to the user. Everywhere except iOS this is a
 *  normal download (the <a download> filename is honoured). On iOS Safari the
 *  download attribute is IGNORED for blob: URLs — the file saves as a generic,
 *  extension-less "download", so when the user re-shares it (e.g. to WhatsApp)
 *  the recipient gets a file no app can open. So on iOS we hand it to the share
 *  sheet as a properly named File, which preserves the name, extension and MIME
 *  type. Falls back to the plain download if the Web Share API isn't usable
 *  (e.g. the user gesture lapsed). */
export async function deliverFile(blob: Blob, filename: string, mime: string): Promise<void> {
  if (blockIfLocked()) return;
  const nav = navigator as Navigator & {
    share?: (d: { title?: string; files?: File[] }) => Promise<void>;
    canShare?: (d: { files?: File[] }) => boolean;
  };
  if (isIOS() && typeof nav.share === "function") {
    try {
      const file = new File([blob], filename, { type: mime });
      if (typeof nav.canShare !== "function" || nav.canShare({ files: [file] })) {
        await nav.share({ title: filename, files: [file] });
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      /* gesture lapsed / share unsupported → fall back to a plain download */
    }
  }
  saveBlob(blob, filename);
}
