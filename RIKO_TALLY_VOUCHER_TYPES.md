# Riko Tally Voucher Types — Spec

**Status:** v1 spec, **audited against TallyPrime documentation 2026-06** (see §13). Source of truth for the voucher catalog + the per-role, per-type push hierarchy used by the New Entry flow + the Entries screen approval queue.
**Owner:** Bhaskara
**Reviewers:** Harsh (product), Susse (tech), Sunil (accounts-head review)
**Companion docs:** `RIKO_COMMUNICATION_TEMPLATES.md` (outbound sends), `RIKO_UPLOAD_CAPABILITIES.md` (file ingest), `procedures.ts` (drafted vouchers + entries)
**Last updated:** 2026-06 (post-verification)

---

## 1. Why this document exists

Tally Prime supports roughly 20 distinct voucher types across accounting, inventory, and order categories. Each one represents a different KIND of business event — a sale, a payment, a stock movement, a customer order. Each has its own fields, its own ledger-impact pattern, its own GST treatment, and its own approval requirements.

When a Riko user clicks **New entry**, they need:
1. A clear picker — "which kind of voucher am I making?"
2. A per-type form that matches what Tally itself would ask for
3. Automatic computation of GST splits, ledger debits/credits, voucher numbering
4. Routing to the right approver based on amount + maker-checker rules
5. A one-click "Post to Tally" once approved

This document is the **canonical reference** for all 20 types:
- Field schemas per voucher type (required / optional / auto-computed)
- Role-based push hierarchy (who can draft / approve / post each type)
- Approval routing rules (amount thresholds + maker ≠ checker)
- Per-type ledger-impact templates
- GST treatment per type
- Voucher numbering conventions
- Real-world worked examples

It is paired with the existing two spec files. Together they form Riko's three-pillar grammar:
- **Communication Templates** — outbound sends to parties (templates.md)
- **Upload Capabilities** — inbound files → drafted vouchers (uploads.md)
- **Voucher Types** — the canonical Tally taxonomy + creation grammar (this doc)

---

## 2. The voucher taxonomy

### 2.1 Accounting Vouchers (8 types)

Every transaction that affects the books is an accounting voucher. The 8 standard Tally types:

| # | Voucher | Direction | What it represents |
|---|---|---|---|
| 1 | **Sales** | Outward | Goods/services sold; revenue + tax recognised |
| 2 | **Purchase** | Inward | Goods/services bought; expense/asset + tax claimable |
| 3 | **Receipt** | Inflow | Money received (cash/bank) against a debtor |
| 4 | **Payment** | Outflow | Money paid (cash/bank) to a creditor or expense |
| 5 | **Contra** | Internal | Fund transfer between own bank/cash accounts |
| 6 | **Journal** | Adjustment | Non-cash entries — depreciation, accruals, write-offs, reclassifications |
| 7 | **Credit Note** | Reversal | Reduces a prior sales invoice — return or discount given |
| 8 | **Debit Note** | Reversal | Reduces a prior purchase bill — return or discount received |

### 2.2 Inventory Vouchers (8 types)

Track stock movements. May or may not affect accounting depending on context.

| # | Voucher | Direction | What it represents |
|---|---|---|---|
| 9 | **Stock Journal** | Internal | Inter-godown transfer, material consumption, production output |
| 10 | **Physical Stock** | Adjustment | Periodic physical count adjustments (annual counts) |
| 11 | **Material In** | Inward | Material received for job-work / subcontracting (no purchase voucher) |
| 12 | **Material Out** | Outward | Material sent for job-work / subcontracting (no sales voucher) |
| 13 | **Delivery Note** | Outward | Goods dispatched but not yet invoiced |
| 14 | **Receipt Note** | Inward | Goods received but not yet billed |
| 15 | **Rejection In** | Inward | Customer return goods received, Credit Note not yet posted |
| 16 | **Rejection Out** | Outward | Vendor return goods sent, Debit Note not yet posted |

### 2.3 Order Vouchers (2 types)

Commitment-level vouchers — represent a future transaction, not yet executed.

| # | Voucher | Direction | What it represents |
|---|---|---|---|
| 17 | **Sales Order** | Outward | Customer commitment, pre-invoice (used to track confirmed but un-delivered orders) |
| 18 | **Purchase Order** | Inward | Vendor commitment, pre-bill (used to track committed POs awaiting delivery) |

### 2.4 Other (2 types)

| # | Voucher | Direction | What it represents |
|---|---|---|---|
| 19 | **Bank Recon** | Match | Riko-specific reconciliation entry — match a bank statement line to a Tally voucher |
| 20 | **Memorandum** | Non-accounting | Tracking voucher; doesn't affect books; used for handshakes, drafts, agreements |

### 2.5 Voucher variants (post-Phase 1)

- **Optional Voucher** — forward-dated; doesn't affect books until activated
- **Reversing Journal** — auto-reverses on a future date (used for accruals)
- **Post-dated** — entered today, takes effect on a future date

These flags can be applied to most accounting voucher types. Phase 1 doesn't model them; they appear in §11 (deferred features).

---

## 3. Per-type field schema

For each voucher type, this section defines:
- **Required fields** — without which the voucher can't be posted
- **Optional fields** — per-business config decides which appear
- **Auto-computed fields** — GST split, totals, ledger impact
- **Per-type ledger conventions** — which debit, which credit
- **GST treatment** — taxable / exempt / RCM / export
- **Voucher number prefix**

### 3.1 Sales

**Voucher prefix:** `SV/YY-YY/NNNN` (e.g., `SV/25-26/0142`)
**Form shell:** PartyDocForm

| Field | Required | Source | Notes |
|---|---|---|---|
| `voucher_no` | yes | auto | Series-scoped to FY |
| `date` | yes | user | Defaults today; max +30d, min -90d |
| `party` | yes | tally:party_master | Must be a Sundry Debtor |
| `party_gstin` | optional | from party | Auto-pulled |
| `place_of_supply` | yes | computed from party state | Drives CGST+SGST vs IGST |
| `items[]` | yes | tally:items_master | Per row: sku + qty + rate + HSN + amount |
| `discount_pct` | optional | user | Per-row or voucher-level |
| `cgst_amount` | auto | rate × taxable_value | Per HSN if intra-state |
| `sgst_amount` | auto | rate × taxable_value | Per HSN if intra-state |
| `igst_amount` | auto | rate × taxable_value | Per HSN if inter-state |
| `cess_amount` | auto | rate × taxable_value | If applicable |
| `total_amount` | auto | sum(items) + tax − discount | |
| `narration` | optional | user | Free text |
| `terms` | optional | user | Payment terms, due date |
| `dispatch_doc_no` | optional | user | Lorry receipt / waybill |
| `attachment` | optional | user | Linked PO / GRN / etc |

**Ledger impact (₹1,00,000 + 18% GST intra-state):**
```
Debtor (party)                  Dr  1,18,000
  Sales A/c                              Cr  1,00,000
  Output CGST 9%                         Cr     9,000
  Output SGST 9%                         Cr     9,000
```

**GSTR impact:** Appears in GSTR-1 outward supplies (B2B if party has GSTIN, else B2C).

### 3.2 Purchase

**Voucher prefix:** `PV/YY-YY/NNNN`
**Form shell:** PartyDocForm (purchase variant)

| Field | Required | Source | Notes |
|---|---|---|---|
| `voucher_no` | yes | auto | |
| `bill_no` | yes | user | Vendor's bill number — different from our internal voucher_no |
| `bill_date` | yes | user | Date on the vendor's bill |
| `vendor` | yes | tally:party_master | Must be a Sundry Creditor |
| `vendor_gstin` | optional | from vendor | Triggers ITC eligibility check |
| `items[]` | yes | tally:items_master | If inventory tracking on |
| `expense_ledger` | yes if no items | tally:ledger_master | E.g., "Indirect Expenses · Communication" |
| `cgst / sgst / igst` | auto | from rate | |
| `itc_eligibility` | computed | ITC rules | Default eligible; flagged if GSTIN not in 2B |
| `tds_section` | optional | user | If TDS applicable (194Q, 194J, etc.) |
| `tds_amount` | auto | from section + rate | |
| `total_amount` | auto | computed | |

**Ledger impact (₹50,000 + 18% GST intra-state, freight expense):**
```
Freight & Logistics             Dr 50,000
Input CGST 9%                   Dr  4,500
Input SGST 9%                   Dr  4,500
  Vendor (Creditors)                     Cr 59,000
```

**GSTR impact:** Appears in GSTR-2 inward supplies (claimable ITC subject to 2B match).

### 3.3 Receipt

**Voucher prefix:** `RV/YY-YY/NNNN`
**Form shell:** PaymentReceiptForm

| Field | Required | Source | Notes |
|---|---|---|---|
| `voucher_no` | yes | auto | |
| `date` | yes | user | Date money received |
| `party` | yes | tally:party_master | The customer paying us |
| `amount` | yes | user | Total received |
| `payment_mode` | yes | user | Cash / Cheque / NEFT / RTGS / UPI / Card |
| `bank_ledger` | yes | tally:ledger_master | If non-cash |
| `utr` | optional | user | For NEFT/RTGS/IMPS |
| `cheque_no` | conditional | user | Required if mode = Cheque |
| `against_invoices` | optional | user | FIFO match against open invoices |
| `narration` | optional | user | |

**Ledger impact (₹1,18,000 received from Nykaa via NEFT against INV-1234):**
```
HDFC Bank — Current             Dr 1,18,000
  Nykaa (Debtors)                        Cr 1,18,000
[Bill-wise: INV-1234 settled]
```

### 3.4 Payment

**Voucher prefix:** `PMT/YY-YY/NNNN`
**Form shell:** PaymentReceiptForm

Same shape as Receipt but reversed direction. Adds:
- `tds_deduction` — TDS withheld from payment (auto-computed if vendor TDS-applicable)
- `against_bills` — FIFO match against open vendor bills

**Ledger impact (₹6,18,000 paid to Sandalwood Suppliers via RTGS, TDS ₹6,180 @ 0.1% u/s 194Q):**
```
Sandalwood Suppliers (Creditors)  Dr 6,18,000
  HDFC Bank — Current                    Cr 6,11,820
  TDS Payable (194Q)                     Cr     6,180
```

### 3.5 Contra

**Voucher prefix:** `CN/YY-YY/NNNN`
**Form shell:** ContraForm

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | |
| `from_ledger` | yes | Source bank/cash |
| `to_ledger` | yes | Destination bank/cash |
| `amount` | yes | |
| `mode` | yes | Transfer / Cheque / Cash deposit / Cash withdrawal |
| `reference` | optional | Cheque no / UTR |
| `narration` | optional | |

**Ledger impact (₹2,00,000 HDFC → ICICI):**
```
ICICI Bank — Current    Dr 2,00,000
  HDFC Bank — Current          Cr 2,00,000
```

**GSTR impact:** None (same-PAN transfer).

### 3.6 Journal

**Voucher prefix:** `JV/YY-YY/NNNN`
**Form shell:** JournalForm

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | |
| `ledger_lines[]` | yes (min 2) | Per line: ledger + debit/credit + amount |
| `narration` | yes | Mandatory for Journal — auditor requirement |
| `attachment` | recommended | Backup doc (calculation, board resolution, etc.) |

**Validation:** Sum of debits MUST equal sum of credits.

**Ledger impact (Quarterly depreciation ₹15,000):**
```
Depreciation                    Dr 15,000
  Accumulated Depreciation             Cr 15,000
```

**Common Journal uses:**
- Depreciation
- Accruals (interest, salary, audit fees)
- Reclassifications (mis-posted ledgers)
- Year-end provisions
- Bad-debt write-offs

### 3.7 Credit Note

**Voucher prefix:** `CR/YY-YY/NNNN`
**Form shell:** PartyDocForm (credit note variant)

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | |
| `party` | yes | The customer being credited |
| `original_invoice_ref` | yes | Original Sales voucher reference — links the reversal |
| `reason` | yes | Return / Discount / Rate revision / etc |
| `items[]` | yes | Returned items (subset of original) |
| `gst_reversal` | auto | Reverses original GST proportionally |
| `total_amount` | auto | |

**Ledger impact (₹11,800 credit on a ₹1,18,000 invoice — 10% discount given):**
```
Sales A/c                       Dr 10,000
Output CGST 9%                  Dr    900
Output SGST 9%                  Dr    900
  Debtor (party)                        Cr 11,800
```

**GSTR impact:** Reduces GSTR-1 outward; matches against original invoice in CDNR schedule.

### 3.8 Debit Note

**Voucher prefix:** `DR/YY-YY/NNNN`
**Form shell:** PartyDocForm (debit note variant)

Same structure as Credit Note but reversed direction.

**Ledger impact (₹5,900 debit on a ₹59,000 bill — vendor under-delivered 10%):**
```
Vendor (Creditors)              Dr 5,900
  Freight & Logistics                   Cr 5,000
  Input CGST 9%                         Cr   450
  Input SGST 9%                         Cr   450
```

### 3.9 Stock Journal

**Voucher prefix:** `STJ/YY-YY/NNNN`
**Form shell:** InventoryForm

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | |
| `movement_type` | yes | Transfer / Consumption / Production |
| `source_godown` | yes if transfer/consumption | |
| `destination_godown` | yes if transfer/production | |
| `items[]` | yes | qty + rate (for valuation) |
| `narration` | optional | |

**Ledger impact:** Usually none (stock-only movement). Exception: production with overheads gets a journal entry for value-add.

### 3.10 Physical Stock

**Voucher prefix:** `PHY/YY-YY/NNNN`
**Form shell:** InventoryForm

Used for periodic physical count adjustments. Compares system stock vs counted stock; creates an adjustment entry for the variance.

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | Count date |
| `godown` | yes | Single godown per voucher |
| `count_entries[]` | yes | Per row: sku + counted_qty (system_qty auto-fills) |
| `variance_treatment` | yes | Write-off / Discrepancy account |
| `narration` | yes | Auditor requirement |

**Ledger impact (₹18,000 inventory shortage):**
```
Inventory Adjustment Loss       Dr 18,000
  Closing Stock                         Cr 18,000
```

### 3.11 Material In

**Voucher prefix:** `MIN/YY-YY/NNNN`
**Form shell:** InventoryForm

Material received for job-work (subcontracting). No purchase voucher because we still own the material; the vendor's just processing.

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | |
| `from_party` | yes | The job-worker returning processed material |
| `original_material_out_ref` | yes | Links to the Material Out voucher when we sent it |
| `items[]` | yes | Should match Material Out, may include processed quantities |
| `narration` | recommended | |

**Ledger impact:** None directly. Material movement only.

### 3.12 Material Out

**Voucher prefix:** `MOUT/YY-YY/NNNN`
**Form shell:** InventoryForm

Material sent for job-work (subcontracting).

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | |
| `to_party` | yes | The job-worker |
| `expected_return_date` | optional | For ageing tracking |
| `items[]` | yes | |
| `narration` | recommended | |

### 3.13 Delivery Note

**Voucher prefix:** `DN/YY-YY/NNNN`
**Form shell:** PartyDocForm (delivery variant)

Goods dispatched, Sales voucher not yet posted (lag between dispatch + invoicing).

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | Dispatch date |
| `party` | yes | The customer receiving goods |
| `against_sales_order` | optional | Links to the SO if exists |
| `items[]` | yes | What's being shipped |
| `lr_no` | optional | Lorry receipt number |
| `vehicle_no` | optional | |
| `eway_bill_no` | optional | |
| `narration` | optional | |

**Ledger impact:** None until linked Sales voucher is posted.

### 3.14 Receipt Note

**Voucher prefix:** `GRN/YY-YY/NNNN`
**Form shell:** PartyDocForm (receipt-note variant)

Goods received, Purchase voucher not yet posted.

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | Receipt date |
| `vendor` | yes | |
| `against_purchase_order` | optional | Links to PO if exists |
| `items[]` | yes | |
| `quality_check_status` | optional | Pass / Fail / Partial |
| `narration` | optional | |

**Ledger impact:** None until linked Purchase voucher posted.

### 3.15 Rejection In

**Voucher prefix:** `RJI/YY-YY/NNNN`
**Form shell:** PartyDocForm (rejection variant)

Customer returns goods. Pre-Credit-Note tracking.

### 3.16 Rejection Out

**Voucher prefix:** `RJO/YY-YY/NNNN`
**Form shell:** PartyDocForm (rejection variant)

Vendor returns goods we'd shipped. Pre-Debit-Note tracking.

### 3.17 Sales Order

**Voucher prefix:** `SO/YY-YY/NNNN`
**Form shell:** PartyDocForm (order variant)

Customer commitment. Doesn't affect books or stock until fulfilment.

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | Order date |
| `party` | yes | |
| `items[]` | yes | qty + rate (price commitment) |
| `delivery_date` | yes | Expected delivery |
| `payment_terms` | optional | Net 30 / 50% advance / etc. |
| `narration` | optional | |

**Ledger impact:** None.

### 3.18 Purchase Order

**Voucher prefix:** `PO/YY-YY/NNNN`
**Form shell:** PartyDocForm (order variant)

Same shape as Sales Order, reversed direction (we → vendor).

### 3.19 Bank Recon

**Voucher prefix:** `BR/YY-YY/NNNN`
**Form shell:** Specialised (not user-created — generated by `bank-recon` procedure)

Internal voucher type. Phase 1 keeps this as Riko-specific; not surfaced in the New Entry type selector.

### 3.20 Memorandum

**Voucher prefix:** `MEMO/YY-YY/NNNN`
**Form shell:** MemoForm

Non-accounting tracking voucher. For:
- Handshake agreements (before formal PO)
- Reminders / notes to future-self
- Tracking pre-decisions ("the founder agreed to a 5% discount on Q3 orders")
- Conditional commitments

| Field | Required | Notes |
|---|---|---|
| `voucher_no` | auto | |
| `date` | yes | |
| `narration` | yes | Free-text, this IS the voucher |
| `attachment` | optional | |
| `party` | optional | If related to a specific party |
| `amount` | optional | Reference amount (non-accounting) |

**Ledger impact:** None. Doesn't appear in books. Visible only in the Memorandum register.

---

## 4. Role-based push hierarchy

The full matrix: **per-role × per-voucher-type × per-action** (draft / approve / post).

Action codes:
- **D** = Draft (create the voucher as draft, route for approval)
- **A** = Approve (move from pending → approved)
- **P** = Post (write to Tally)

### 4.1 Permissions matrix

| Voucher | Admin | Accounts-Head | Accounts | Junior-Accounts | Manager | Sales | Field-Sales | Viewer |
|---|---|---|---|---|---|---|---|---|
| **Sales** | DAP | DAP | DAP | D | DAP | DA | D | — |
| **Purchase** | DAP | DAP | DAP | D | DA | — | — | — |
| **Receipt** | DAP | DAP | DAP | D | DAP | DA | D | — |
| **Payment** | DAP | DAP | DAP | D | DA | — | — | — |
| **Contra** | DAP | DAP | DAP | — | — | — | — | — |
| **Journal** | DAP | DAP | DAP | — | — | — | — | — |
| **Credit Note** | DAP | DAP | DAP | D | DA | D | — | — |
| **Debit Note** | DAP | DAP | DAP | D | DA | — | — | — |
| **Stock Journal** | DAP | DAP | DAP | D | DA | — | — | — |
| **Physical Stock** | DAP | DAP | DA | — | — | — | — | — |
| **Material In** | DAP | DAP | DAP | D | DA | — | — | — |
| **Material Out** | DAP | DAP | DAP | D | DA | — | — | — |
| **Delivery Note** | DAP | DAP | DAP | D | DA | D | D | — |
| **Receipt Note** | DAP | DAP | DAP | D | DA | — | — | — |
| **Rejection In** | DAP | DAP | DAP | D | DA | D | — | — |
| **Rejection Out** | DAP | DAP | DAP | D | DA | — | — | — |
| **Sales Order** | DAP | DAP | DAP | D | DA | D | D | — |
| **Purchase Order** | DAP | DAP | DAP | D | DA | — | — | — |
| **Bank Recon** | DAP | DAP | DAP | — | — | — | — | — |
| **Memo** | DAP | DAP | DAP | D | D | D | D | — |

### 4.2 Why the matrix looks this way

**Junior-Accounts: draft-only on most types.**
The clerical role. They take physical bills / invoices / receipts and key them in. They never approve or post — that's a control to prevent embezzlement (the classic maker-checker pattern). They CAN'T touch Journal or Contra because those require accounting judgment.

**Accounts: full DAP on most accounting types.**
The operational role. Posts payment vouchers, reconciles bank, prepares journal entries for senior review. Can't post Physical Stock (year-end count requires Accounts-Head sign-off — material write-off has audit implications).

**Accounts-Head: full DAP on everything.**
Senior accounting authority. Reviews everything Junior + Accounts queue up. Has approve+post on Physical Stock specifically.

**Manager: drafts the operational side, approves but doesn't post the financial side.**
Manager is an operational role — they own Sales / Receipt operations end-to-end (DAP). For Purchase / Payment / non-Sales-Receipt, they can approve but the actual post requires Accounts (so the books-keeper still touches Tally last).

**Sales: drafts Sales, Receipt, Credit Note, Delivery Note, Sales Order, Rejection In.**
Frontline sales team. Drafts what they cause (sales invoices, returns, customer orders, deliveries). Can approve their own drafts up to their amount tier (small invoices). Never touches purchase / payment / journal.

**Field-Sales: drafts Sales, Receipt, Sales Order, Delivery Note, Memo.**
On-route teams. Pure clerical drafting from the field. Never approves.

**Viewer: read-only.** No actions on anything.

**Admin: everything.** Override-capable for compliance / emergency.

### 4.3 Maker ≠ Checker enforcement

Already implemented in `entries.tsx` approval-queue filter:
```ts
ENTRIES.filter(e =>
  e.state === "pending" &&
  canApproveAmount(role, e.amount) &&
  canEntryAction(role, e.type, "approve") &&
  e.createdByRole !== role,  // ← Maker can't approve their own draft
)
```

This applies even when the maker has approve permission for their own type. Prevents single-person fraud.

### 4.4 Amount-based approval thresholds (single-step, per user choice)

Re-states the existing 4-tier `APPROVAL_THRESHOLDS`:

| Amount | Min approver role |
|---|---|
| < ₹10,000 | any (any of: accounts / accounts-head / manager / admin) |
| ₹10K – ₹1L | accounts or above (excludes manager for non-sales/receipt) |
| ₹1L – ₹10L | accounts-head or above |
| > ₹10L | admin only |

**Higher tiers short-circuit lower approvers.** A ₹12L Sales draft created by Sales role can be drafted by Sales, but only Admin can approve it (because amount > ₹10L). The matrix doesn't override the threshold; threshold sets the floor.

**No 2-step approval in Phase 1** per user choice. Future: per-business toggle for >₹50L → 2 signoffs.

---

## 5. Voucher numbering conventions

Each type uses a stable prefix encoded in `voucher_no`. FY-scoped (April-March). Per-business prefix override available in Settings.

| Type | Prefix |
|---|---|
| Sales | SV |
| Purchase | PV |
| Receipt | RV |
| Payment | PMT |
| Contra | CN |
| Journal | JV |
| Credit Note | CR |
| Debit Note | DR |
| Sales Order | SO |
| Purchase Order | PO |
| Delivery Note | DN |
| Receipt Note | GRN |
| Stock Journal | STJ |
| Physical Stock | PHY |
| Material In | MIN |
| Material Out | MOUT |
| Rejection In | RJI |
| Rejection Out | RJO |
| Bank Recon | BR |
| Memorandum | MEMO |

Full format: `<PREFIX>/<FY-Short>/<4-digit-sequence>`. Example: `SV/25-26/0142` = 142nd Sales voucher of FY 2025-26.

---

## 6. Form shell mapping

20 voucher types → 6 form shells. Each shell renders the right field subset based on the chosen type's config.

| Form shell | Voucher types | Field count |
|---|---|---|
| **PartyDocForm** | Sales, Purchase, Credit Note, Debit Note, Sales Order, Purchase Order, Delivery Note, Receipt Note, Rejection In, Rejection Out | ~15 fields |
| **PaymentReceiptForm** | Payment, Receipt | ~10 fields |
| **ContraForm** | Contra | ~6 fields |
| **JournalForm** | Journal | dynamic (2+ ledger lines) |
| **InventoryForm** | Stock Journal, Physical Stock, Material In, Material Out | ~8 fields + dynamic items |
| **MemoForm** | Memorandum, Bank Recon | 3-4 fields |

Each form shell knows which fields to render based on `voucher_type` prop. E.g., PartyDocForm hides `against_purchase_order` when the type is Sales but shows it when type is Receipt Note.

---

## 7. Real-world worked examples

For each voucher type, the spec includes a complete example showing:
1. The business event (e.g., "Nykaa pays ₹1.18L for March settlement")
2. The form input (every field filled)
3. The auto-computed ledger impact
4. The GSTR impact (if any)
5. The Day Book row that results

These appear in the per-type sections (§3.1 – §3.20). Full examples available on request to keep this doc scannable.

---

## 8. Voucher-state lifecycle

Already modeled in code. **draft → pending → approved → posted | rejected**.

State transitions:

```
[New entry button clicked]
        │
        ▼
   ┌─────────┐
   │  draft  │  ← creator owns it; can edit freely
   └────┬────┘
        │ Submit for approval
        ▼
   ┌─────────┐
   │ pending │  ← in approval queue; only approver can act
   └────┬────┘
        │
   ┌────┴────┐
   │         │
   ▼         ▼
[Approve]  [Reject]
   │         │
   ▼         ▼
┌────────┐  ┌──────────┐
│approved│  │ rejected │  ← bounced back to creator with reason
└───┬────┘  └──────────┘
    │
    │ Post to Tally
    ▼
┌────────┐
│ posted │  ← voucher number assigned; locked from edit
└────────┘
```

### 8.1 Direct posting (no pending state)

When a user has draft + approve + post permission AND the amount is within their approval threshold, the modal offers a "Post directly" CTA that skips the pending state.

### 8.2 Auto-rejection

If a pending voucher sits unactioned for 7 days, Riko sends a daily reminder to the approver. After 14 days, it's auto-rejected with reason "approval window expired" and bounces back to the creator.

### 8.3 Edit rejected drafts

A rejected draft returns to state `draft`. The creator can edit and re-submit. The rejection reason is preserved in the history.

---

## 9. Settings / configuration (per-business)

- **Voucher number prefix** per type (override the defaults in §5)
- **Default ledger** per voucher type (e.g., default expense ledger for unspecified Purchase items)
- **Default narration template** per type
- **Per-type amount thresholds** (optional — override the global 4-tier with per-type tiers)
- **TDS sections enabled** (per vendor or globally — drives Payment voucher TDS auto-deduction)
- **Place-of-supply default** (for B2C invoices where party state is unknown)
- **Auto-post threshold** (high-confidence drafts ≤ this auto-post)
- **2-step approval threshold** (off by default; configurable for future)

---

## 10. Audit log + regulatory

### 10.1 Per-voucher audit row

Every state transition writes to `entry_audit`:

```sql
CREATE TABLE entry_audit (
  id uuid PRIMARY KEY,
  entry_id uuid REFERENCES entries(id),
  state_transition TEXT NOT NULL,   -- 'drafted' | 'submitted' | 'approved' | 'rejected' | 'posted'
  actor_user_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  notes TEXT,                        -- e.g. rejection reason
  state_before JSONB,                 -- entry snapshot before transition
  state_after JSONB,                  -- entry snapshot after
  INDEX (entry_id, timestamp DESC)
);
```

### 10.2 Retention

7 years per Income Tax Act + Companies Act. Posted vouchers cannot be deleted from Tally (only voided). The audit trail proves who did what when.

### 10.3 Anti-fraud controls

- Maker ≠ Checker enforced at code level
- Amount-tier thresholds enforced at code level
- All overrides by Admin logged with a reason field
- Suspicious patterns (e.g., same maker repeatedly drafting just-under-threshold amounts) surfaced in agent proposals for partner review

---

## 11. Deferred features (post-Phase 1)

- **Optional Voucher** flag — pre-record entries that activate later
- **Reversing Journal** — auto-reverses on a future date
- **Post-dated** vouchers
- **Recurring entries** — monthly auto-create from a template (rent, salary, subscription)
- **Bulk voucher creation from spreadsheet** — adjacent to `spreadsheet-import` procedure from Addendum F
- **Per-type custom field extensions** — businesses can add company-specific fields (e.g., project code on Sales)
- **2-step approval** for amounts > ₹50L (per-business toggle)
- **E-invoice generation** for Sales above the ₹5Cr threshold (IRN + QR code)
- **E-way bill generation** for Delivery Notes above ₹50K
- **Bank-statement auto-match → Receipt/Payment** (already partly in `bank-statement-import` procedure)

---

## 12. Glossary

- **Sundry Debtor** — Customer who owes us money (default ledger group for Sales)
- **Sundry Creditor** — Vendor we owe money to (default ledger group for Purchase)
- **Direct Expense** — Expenses directly tied to revenue (COGS, freight inbound)
- **Indirect Expense** — Overheads (office rent, communication, admin)
- **Place of Supply** — Drives whether GST is CGST+SGST (intra-state) or IGST (inter-state)
- **HSN/SAC** — Harmonised System of Nomenclature (goods) / Services Accounting Code (services)
- **ITC** — Input Tax Credit; GST paid on purchases, claimable against output GST
- **RCM** — Reverse Charge Mechanism; certain purchases where the buyer pays GST instead of seller collecting
- **TDS** — Tax Deducted at Source; withholding tax under various IT sections
- **Maker / Checker** — The person who drafts (maker) must be different from the person who approves (checker)
- **FY** — Financial Year; in India, April 1 – March 31
- **Voucher** — The atomic unit of accounting; any business transaction is recorded as a voucher
- **Journal Voucher** — Specific Tally type for non-cash adjustments
- **Day Book** — Chronological list of all posted vouchers
- **Ledger** — A specific account (e.g., "HDFC Bank Current") that vouchers debit or credit

---

## Appendix · Catalog summary

Post-verification (§13), the catalog is 22 modelled Tally voucher types + 1 Riko-layer entry + 2 deliberately deferred:

| Category | Types | Phase 1 status |
|---|---|---|
| Accounting | 9 (Sales, Purchase, Receipt, Payment, Contra, Journal, CN, DN, Reversing Journal) | **All built** |
| Inventory | 8 (Stock Journal, Physical Stock, Material In/Out, Delivery Note, Receipt Note, Rejection In/Out) | **All built** |
| Order | 4 (Sales Order, Purchase Order, Job Work In Order, Job Work Out Order) | **All built** |
| Non-accounting | 1 (Memorandum) | **Built** |
| Riko-layer | 1 (Bank Recon — not a Tally voucher type; see §13.2) | **Built** |
| Deferred (Tally) | 2 (Payroll, Attendance — need employee module) | **Deferred** |
| **Total modelled** | **22 Tally types + 1 Riko entry** | **Built in Phase 1** |

---

*End of spec body. The prototype implementation covers 22 voucher types via 6 reusable form shells + extended ENTRY_MATRIX + full NewEntryModal flow. Production-bound features (Optional / Recurring / E-invoice / E-way bill / Payroll) are spec'd as roadmap.*

---

## 13. Verification audit — checked against TallyPrime docs (2026-06)

This section records the external verification pass. The voucher model, RBAC hierarchy, and approval routing were checked against TallyPrime's official documentation and current GST rules. **Headline: the core design is practically workable and maps directly onto how TallyPrime actually behaves** — with four corrections applied (logged below).

### 13.1 ✅ Validated against Tally docs

**Maker-checker is NATIVE to TallyPrime — not a Riko invention.**
TallyPrime's **Transaction Authorisation** model is exactly what we built:
- "Every transaction created by one user (the **maker**) is sent for approval by another user (the **checker / authoriser**)."
- "Voucher approval with **value-based limits**, **role-wise verification**, and controlled posting to accounts. If a voucher exceeds the assigned limit, it is automatically routed to a verifier/authoriser before it is posted."
- Voucher marked **Pending for Authorisation** → authoriser approves/rejects → on approval "becomes part of books."
- **Segregation of Duties (SoD)** is an explicit Tally concept: "no single person can control an entire process."
- Native roles: **Owner/Administrator**, **Data Entry Operator**, **Tally Auditor** (the "Tally Audit" feature marks vouchers verified/flagged).

Our `ENTRY_MATRIX` (per-role × per-type × draft/approve/post), `APPROVAL_THRESHOLDS` (value-based routing), maker ≠ checker filter, and draft → pending → approved → posted lifecycle are a faithful model of this. Riko's 8 roles are a finer-grained expansion of Tally's Owner / Data-Entry / Auditor trichotomy — defensible and realistic.
*Source: help.tallysolutions.com (Manage Users, Access Control), antraweb.com (Transaction Authorisation Module), brillianttechnologies.net (SoD on Tally).*

**18 of our voucher types are genuine TallyPrime default types.** TallyPrime ships **24 default voucher types** across accounting / inventory / order / non-accounting / payroll. Our accounting 8 (Sales, Purchase, Receipt, Payment, Contra, Journal, Credit Note, Debit Note) and inventory 8 (Stock Journal, Physical Stock, Material In, Material Out, Delivery Note, Receipt Note, Rejections In, Rejections Out) match exactly.
*Source: tallysolutions.com (Accounting, Inventory & Order Vouchers in TallyPrime).*

**E-invoice threshold ₹5 Cr — correct** (deferred-features section). Confirmed current as of 2026: any business with AATO > ₹5 Cr in any FY from 2017-18 onward must generate IRNs. **Added nuance:** businesses > ₹10 Cr must report invoices within a **30-day window** (effective 1 Apr 2025). A reduction to ₹2 Cr is proposed but not yet in force.
*Source: tallysolutions.com (E-Invoicing Limit in India), einvoice6.gst.gov.in.*

**E-way bill ₹50K, MSME 45-day payment window — both correct** as modelled.

### 13.2 ⚠️ Corrections applied after verification

**Correction 1 — GST is exclusive-of-tax by default (code bug, fixed).**
The original `computeLedgerImpact()` treated the entered amount as GST-**inclusive** (divided by 1.18 to back-out taxable value). TallyPrime's **default** is GST-**exclusive**: the line total (qty × rate) IS the taxable value, and GST is added **on top** — "Inclusive of Tax" is a separate opt-in mode (Enable Item Rate Inclusive of Tax).
**Fix:** ledger-impact preview now treats the items sub-total as taxable, adds CGST 9% + SGST 9% on top, and bills the debtor/creditor the grossed-up total. Applied to Sales, Purchase, Credit Note, Debit Note.
*Source: help.tallysolutions.com (Record Sales Under GST; Enable Rate Inclusive of Tax).*

**Correction 2 — "Bank Recon" is NOT a Tally voucher type (reclassified).**
Bank Reconciliation is a TallyPrime *feature* (the Bank Reconciliation Statement), not a voucher type. The catalog now labels `bank-recon` explicitly as "Riko layer (not a Tally voucher)" so the team doesn't expect it to post as a voucher. The actual reconciliation still produces real Receipt/Payment vouchers (via the `bank-statement-import` procedure in Addendum F).

**Correction 3 — added 3 missing transactional types (now 22 modelled).**
The catalog was missing **Job Work In Order**, **Job Work Out Order** (order vouchers), and **Reversing Journal** (non-accounting). All three are now in the EntryType union, ENTRY_TYPE_META, and ENTRY_MATRIX. Job-work orders reuse the party-doc form shell; Reversing Journal reuses the journal shell with a post reserved for Accounts-Head.

**Correction 4 — Payroll + Attendance deliberately deferred (documented gap).**
TallyPrime's remaining 2 default types — **Payroll** and **Attendance** — require an employee master + attendance-tracking data model that Riko doesn't have yet. These are out of Phase 1 scope by design, not oversight. They'd land alongside a future Payroll module.

### 13.3 Notes on what's illustrative vs canonical

- **Voucher number prefixes** (SV / PV / RV / etc.) are **Riko conventions, not Tally defaults.** TallyPrime's default auto-numbering is plain sequential (1, 2, 3…) per voucher type per FY; prefixed formats require a numbering-method customisation (Auto (Manual Override) / prefix-suffix config). Our prefixes are a readable demo choice — flagged so nobody assumes Tally ships them.
- **The 4-tier amount thresholds** (₹10K / ₹1L / ₹10L) are Riko defaults. Tally's Transaction Authorisation lets each business set its own value bands — our tiers are a sensible starting config, configurable per §9.
- **Ledger names** in the impact previews ("Indirect Expenses", "Sundry Debtors") are standard Tally groups, but the exact ledger a voucher hits is per-business — production resolves it from the company's actual ledger master + vendor/ledger memory (Addendum F §7).

### 13.4 Practical-workability verdict

**Workable.** The maker-checker hierarchy, value-based approval routing, voucher-state lifecycle, and segregation-of-duties model are not just plausible — they mirror TallyPrime's own Transaction Authorisation feature, which thousands of Indian SMBs already run. The write-back target (drafted voucher → approval chain → post to Tally) aligns with how Tally expects vouchers to flow. The main production dependencies are: (1) the Tally Connector for actual write-back, (2) per-business ledger/numbering config, (3) GST place-of-supply resolution for CGST+SGST vs IGST. None of these contradict the model — they're the wiring the spec already anticipates.

*Verification performed 2026-06 against: help.tallysolutions.com, tallysolutions.com, antraweb.com, brillianttechnologies.net, einvoice6.gst.gov.in. Re-verify GST thresholds before any production launch — they change with Finance Act cycles.*
