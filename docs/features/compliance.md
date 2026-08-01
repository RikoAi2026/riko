# Compliance — GST, TDS, Bank Recon

> Status: Living · Last verified: 2026-08-01 · Code: `src/components/screens/{gst,tds,bank-recon}.tsx`,
> `src/lib/{gstr1-live,gstr2b-live}.ts`, `src/components/knowledge/` (GST skill playbooks)
> **All three tabs are dev-only** (`CLIENT_HIDDEN_TABS`). Nothing here reaches customers yet.

## GST

Reconciliation + filings surface: GSTR-1 outward and GSTR-2B ITC views have live seams
(`gstr1-live.ts`, `gstr2b-live.ts` — plus `get_gstr1_outward_detail` / `get_gstr2b_books_detail`
RPCs), while the filing actions ride INFINI and are not live. The GST *skill playbooks*
(`src/components/knowledge/process-map.tsx` etc.) render the procedure flows — spine +
gateway branches — for the Work surface.

## TDS

Sections, upcoming obligations, deductees — currently **mock-heavy** (`TDS_*` fixtures
from `src/lib/data.ts`). Not live-wired.

## Bank Recon

Statement upload → match → reconcile UX — **mock-heavy**, not live-wired. The saved
bank-statement layout templates live in the Imports library
(`upload-templates` screen, also WIP).

## Limitations (the honest list)

- **Nothing here files anything.** GSTR-1 submit / GSTR-3B file wait on INFINI filing
  APIs; the UI shows build-phase chips rather than pretending.
- TDS and Bank Recon numbers are demo data — do not debug "wrong values" there.
- These tabs stay hidden from clients until live-wired; the graduation path is: wire the
  `*-live.ts` seam → verify → remove the tab id from `CLIENT_HIDDEN_TABS`.
