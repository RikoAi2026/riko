# Riko Upload Capabilities — Spec

**Status:** v1 spec. Source of truth for the parallel session that will design the production extraction pipelines, OCR layouts, and per-business memory backend.
**Owner:** Bhaskara
**Reviewers:** Harsh (product), Susse (tech)
**Companion docs:** `RIKO_COMMUNICATION_TEMPLATES.md` (outbound sends), `procedures.ts` (drafted vouchers + entries)
**Last updated:** 2026-05-27

---

## 1. Why this document exists

Every Indian SMB's bookkeeping reality starts with files. Folders of vendor invoices. Bank statement PDFs the founder downloads each month. Vendor-supplied Excel sheets with sales registers. Photos of paper bills snapped on a phone in a Vodafone-store queue. Tally backups exchanged with the CA. Email threads with attached purchase orders.

The promise Riko's chat empty state already makes — *"attach a file — PDF bills, bank statements, or CSV/Excel batches → Riko drafts the Tally entries"* — is the most direct path from that messy reality to a clean book.

**The hard problem this doc plans for:** *spreadsheets and PDFs vary across businesses.* A Nykaa settlement CSV doesn't look like an Amazon sales report. An HDFC bank statement doesn't look like an ICICI one. A paper bill photographed at an angle has different glare than a scanner-clean PDF. Riko cannot ship "one-size-fits-all" parsing — it needs an extraction pipeline that *learns per business per source* over time, with confidence scoring at every step.

This document covers, exhaustively:

- Which file types Riko ingests
- What depth of extraction we attempt per type
- How we handle the column-mapping problem for spreadsheets
- How we handle the layout problem for bank statements
- What per-business memory we maintain and grow
- How confidence routes a draft (auto-post / queue / ask)
- What validation we run pre-flight
- How multi-file batches are handled (the "drop a folder of last quarter's bills" use case)
- What error states are possible and how each surfaces
- Where these capabilities live in the UI
- What settings the user controls
- Audit log + regulatory framing

It is paired with `RIKO_COMMUNICATION_TEMPLATES.md` (which covers outbound) — together they form the two halves of Riko's voucher-cycle: extraction in, validated send out, audited both directions.

---

## 2. The architecture in one paragraph

Every uploaded file flows through this pipeline:

```
File arrives          →  Sniff type + classify kind  →  Choose pipeline
       │                          │                            │
       ▼                          ▼                            ▼
Single PDF · CSV · ZIP    bill / bank-statement / etc    PDF tier 1/2/3
                                                          spreadsheet sniff
                                                          image OCR
                                                          email parse
                                                                │
                                                                ▼
                                                       Extract fields + rows
                                                                │
                                                                ▼
                                                       Apply per-business memory
                                                       (column mapping, vendor
                                                       alias, ledger memory)
                                                                │
                                                                ▼
                                                       Pre-flight validation
                                                       (dup detection, dates,
                                                       currency, GSTIN, totals)
                                                                │
                                                                ▼
                                                       Per-row confidence score
                                                                │
                                                                ▼
                                            High ≥90%       Med 78-89%      Low <78%
                                                │                │              │
                                                ▼                ▼              ▼
                                          auto-draft         queue review   ask user
                                          in Entries         in Entries     in chat
                                                │                │              │
                                                ▼                ▼              ▼
                                        Founder/Owner approval → post to Tally
                                                            │
                                                            ▼
                                                   Audit row + source-file link
```

The user never sees the pipeline directly. They see a file landing in chat or in the Upload tray, a confirm card asking them to verify a few extractions, then drafts appearing in the Entries queue ready to approve.

Riko's value isn't writing the OCR engine — that's outsourced (Google Cloud Vision / AWS Textract / Tesseract). Riko's value is **the orchestration around it**: choosing the right pipeline, mapping columns to the right ledger fields, applying memory from prior runs, validating against the rest of the book, routing by confidence, and producing an audit trail that defends against GST / RBI scrutiny.

---

## 3. File-type taxonomy

Every uploaded file is classified into one of these top-level types. The type determines which extraction pipeline runs.

### 3.1 PDF — three tiers

**Tier 1 · Text-native PDF**
Has selectable text + tables embedded as structured objects. Generated by software (Tally exports, e-invoices, modern bank statements, GST portal downloads).
- **Detection:** PyPDF2 / pdfplumber `text_layer.exists = true`
- **Extraction:** parse text + table extraction (Camelot / Tabula approach)
- **Speed:** ~1-2 seconds per page
- **Accuracy:** 98%+ on well-formed PDFs
- **Confidence weighting:** start at 0.95 baseline, deduct per-field for missing/ambiguous data

**Tier 2 · Scanned PDF**
Image-based PDF with no selectable text. Generated by hardware scanners or printed-then-scanned workflows. Common for older bills, government documents, some legacy bank statements.
- **Detection:** text layer missing OR contains < 50 chars per page
- **Extraction:** OCR engine pass + layout reconstruction
- **Speed:** ~3-8 seconds per page
- **Accuracy:** 88-94% on clean scans, drops on poor scans
- **Confidence weighting:** start at 0.85 baseline

**Tier 3 · Photo-of-paper PDF**
PDF containing photographs of paper documents. Smartphones generate these via scanner apps (Adobe Scan, CamScanner, iOS Notes scan).
- **Detection:** image layer with EXIF metadata indicating camera capture, or visible perspective distortion / glare patches
- **Extraction:** perspective correction + deskew + OCR + layout reconstruction
- **Speed:** ~5-12 seconds per page
- **Accuracy:** 70-85% depending on photo quality
- **Confidence weighting:** start at 0.75 baseline

### 3.2 Image — JPG / PNG / HEIC / WebP

Direct photos of paper bills, screenshots of e-receipts, WhatsApp-forwarded invoices.

- **Detection:** MIME type `image/*`
- **Extraction:** same pipeline as PDF Tier 3 — perspective correction + OCR + layout
- **Special handling:** HEIC needs format conversion (mac/iOS native format). Multi-page captures (album) treated as multi-document upload.

### 3.3 Spreadsheet — XLSX / XLS / CSV / TSV

The most variable file type by far. Every business uses different column names, column orders, sheet structures.

- **Detection:** MIME `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` (xlsx), `application/vnd.ms-excel` (xls), `text/csv`, `text/tab-separated-values`
- **Extraction:** schema sniff first → column mapping (see §5) → row-by-row parse
- **Multi-sheet handling:** XLSX with multiple sheets → user picks which sheet (or Riko picks the one with the most data rows)
- **Encoding handling:** CSV files in Latin-1 / Windows-1252 (common Indian export defaults) get auto-converted to UTF-8

### 3.4 Email — EML / MSG

Often the most efficient path for vendor invoices. Vendor emails the bill as an attachment + writes context in the body.

- **Detection:** MIME `message/rfc822` (EML), Microsoft Outlook `.msg` proprietary format
- **Extraction:** subject + body text → parse for context (vendor name, amount, reference); attachments recursively unpacked (PDFs/images run through their own pipeline)
- **Sender-domain trust:** known sender domains can short-circuit some validation (e.g., `@nykaa.com` → trust it's a Nykaa settlement)

### 3.5 Tally backup — .tdl exports

Tally Solutions' export format. Sometimes the CA shares a partial export for Riko to ingest.

- **Detection:** `.tdl` extension + Tally header signature
- **Extraction:** parse TDL → extract vouchers / ledger / inventory
- **Use case:** diff against current Tally state + propose merges. Less common; defer code to v2.

### 3.6 ZIP — multi-file packages

Founder zipped a folder of last quarter's bills and dropped it.

- **Detection:** MIME `application/zip`
- **Extraction:** unzip → recurse per-file → each enters its own pipeline → batch UX

### 3.7 Audio — MP3 / WAV / M4A (v2)

Founder records a voice memo "post a payment of 12 lakh to Sandalwood Suppliers, ref XYZ, dated yesterday". Transcribe → parse as a journal narration.

Deferred to v2. Spec'd here so the canonical fields exist.

### 3.8 Camera live capture

Mobile camera roll button next to paperclip. Take photo → image pipeline (§3.2).

---

## 4. UploadKind taxonomy

Once a file's type is known, Riko classifies it into an UploadKind — what KIND of business document it represents. This determines downstream routing.

Current 8 kinds (in code today):
1. `bill` — vendor bill (purchase invoice)
2. `invoice` — sales invoice issued by us
3. `bank-recon` — bank statement (will be renamed to `bank-statement`)
4. `batch-sales` — multi-row sales register
5. `batch-purchase` — multi-row purchase register
6. `batch-receipt` — multi-row receipts list
7. `batch-expense` — multi-row expense list
8. `batch-inventory` — multi-row stock list

Expanded set (target 16):
9. `bank-statement` — replaces `bank-recon` framing
10. `purchase-order` — outgoing PO to a vendor (not yet billed)
11. `gr-note` — goods received note (matched against PO for 3-way recon)
12. `salary-slip` — single employee payroll slip
13. `scanned-bill-photo` — photo of paper bill (distinct from `bill` PDF)
14. `mis-report-csv` — incoming MIS / report dump (typically from a vendor or partner)
15. `email-with-attachments` — EML/MSG with inline + attached docs
16. `tally-backup` — TDL export from Tally

Each UploadKind declares:
- **Detection heuristic** (filename patterns + content-sniff)
- **Target procedure** (`spreadsheet-import` / `bulk-invoice-extraction` / `bank-statement-import` / etc.)
- **Default ledger mapping** (the type of voucher: Sales / Purchase / Payment / Receipt / Journal)
- **Required fields per row** (without which an entry can't be drafted)
- **Post-extraction routing** (entries queue / vouchers proposal / recon queue)

### 4.1 Detection heuristic table

| UploadKind | Filename patterns | Content sniff | Confidence |
|---|---|---|---|
| `bill` | `bill`, `invoice`, `inv`, `tax-invoice` + PDF | "Tax Invoice" / "Bill" in first 500 chars | medium |
| `invoice` | `our-invoice`, `sales-inv`, sequence numbers matching our prefix | "Invoice No" + our company name | high |
| `bank-statement` | `statement`, `account-statement`, bank-name (`hdfc`, `icici` etc) + PDF/CSV | Bank header signature regex | high |
| `batch-sales` | `sales-register`, `sales-batch`, `sales-may` + CSV/XLSX | Headers: invoice_no + amount + GST | high |
| `batch-purchase` | `purchase-register`, `bills-batch` + CSV/XLSX | Headers: bill_no + vendor + amount | high |
| `purchase-order` | `po-`, `purchase-order` + PDF | "Purchase Order" in header | high |
| `gr-note` | `grn-`, `goods-received` + PDF | "Goods Received Note" / "GRN" | high |
| `salary-slip` | `salary-slip`, `payslip` + PDF | "Salary" + "Net Pay" | high |
| `scanned-bill-photo` | `.jpg`/`.png`/`.heic` | EXIF camera metadata + bill-like layout | medium |
| `mis-report-csv` | `mis`, `report`, `summary` + CSV | Multiple metric headers (Revenue, EBITDA, etc) | medium |
| `email-with-attachments` | `.eml`, `.msg` | RFC 822 structure | high |
| `tally-backup` | `.tdl`, `tally-backup-` | Tally header signature | high |

Fallback when no pattern matches: open chat with the file attached and the message "I'm not sure what this is — can you tell me?" → user picks a kind.

---

## 5. Column-mapping layer (the spreadsheet problem)

**This is the deepest part of the spec.** Spreadsheet heterogeneity is the single biggest reason file uploads fail in early SMB AI products. Bandra Soap's Nykaa CSV doesn't match Bandra Soap's Amazon CSV doesn't match Bandra Soap's distributor CSV doesn't match next month's Nykaa CSV (because Nykaa changed their report format).

### 5.1 The flow

```
Spreadsheet uploaded
      │
      ▼
Schema sniffer reads first 5-10 rows
      │
      ▼
Detect header row (typically row 1, but check for empty rows / merged cells)
      │
      ▼
Infer type per column (date / currency / text / int / enum)
      │
      ▼
Check per-business saved mapping templates
   ├── Match found → auto-apply
   └── No match → propose mapping via fuzzy header match
      │
      ▼
User reviews proposed mapping in ColumnMappingPanel
      │
      ▼
User confirms (and optionally saves as new template)
      │
      ▼
Parse all rows with the confirmed mapping
      │
      ▼
Validate + draft entries
```

### 5.2 Canonical field dictionary

Riko maintains a canonical set of ~40 field names. Every source-column maps to ONE canonical field. The dictionary:

**Party + contact**
- `party_name` — name of the customer (sales) or vendor (purchase)
- `party_gstin` — 15-char GSTIN
- `party_pan` — 10-char PAN
- `party_phone`, `party_email`
- `party_address`, `party_state` (drives place-of-supply for GST)

**Document references**
- `invoice_no`, `bill_no`, `po_no`, `gr_no`, `receipt_no`, `payment_voucher_no`
- `reference_no` (free-form; used when nothing more specific matches)

**Dates**
- `invoice_date`, `bill_date`, `due_date`, `payment_date`, `delivery_date`
- `period_start`, `period_end` (for MIS-type entries)

**Amounts**
- `gross_amount`, `discount_amount`, `taxable_amount`
- `cgst_amount`, `sgst_amount`, `igst_amount`, `cess_amount`
- `total_amount`, `net_amount`, `outstanding_amount`
- `rate`, `quantity`, `unit_of_measure`

**Inventory + SKU**
- `sku_id`, `sku_name`, `hsn_code`, `category`, `godown`

**Banking**
- `utr`, `imps_id`, `cheque_no`, `bank_name`, `account_last4`, `ifsc`

**TDS**
- `tds_section`, `tds_rate`, `tds_amount`, `deductee_pan`

**Notes**
- `narration`, `description`, `terms`

### 5.3 Fuzzy header matching

When Riko sees a source column header, it scores match candidates against the canonical dictionary:

- **Exact match** (confidence 1.0): "invoice_no" → `invoice_no`
- **Case-insensitive match** (0.98): "Invoice No" → `invoice_no`
- **Common variants** (0.92): "Inv #", "InvoiceNumber", "Bill No" → `invoice_no` (via known-variants lookup)
- **Levenshtein distance ≤ 2** (0.85): "Invoic No" → `invoice_no`
- **Token overlap** (0.75): "Invoice Reference Number" → `invoice_no`
- **Semantic match** (0.65): "Bill Ref" → `invoice_no`
- **No match** (0.0): user must map manually

### 5.4 Saved column-mapping templates

The first time a Bandra Soap user uploads a Nykaa Settlement CSV, the user does the mapping. Riko then offers to save the mapping as `Bandra Soap × Nykaa Settlement CSV`. Next month's Nykaa upload is auto-mapped — user just clicks Start.

**Template structure:**

```ts
interface ColumnMappingTemplate {
  id: string;                       // "tmpl-bs-nykaa-settlement-v3"
  business_id: string;              // "bandra-soap"
  label: string;                    // "Nykaa Settlement CSV"
  source_pattern: RegExp;           // filename pattern for auto-detect
  upload_kind: UploadKind;          // batch-sales
  mappings: Array<{
    source_column: string;          // "InvoiceID"
    canonical_field: string;        // "invoice_no"
    confidence_at_save: number;     // 0.92
  }>;
  defaults: {                       // values applied to every row from this template
    place_of_supply?: string;       // "Karnataka"
    voucher_type?: string;          // "Sales"
    ledger_overrides?: Record<string, string>;
  };
  created_at: string;
  last_used_at: string;
  use_count: number;
  accuracy: {                       // tracks user-correction rate
    rows_processed: number;
    rows_corrected: number;
  };
}
```

**Versioning:** when the source format changes (Nykaa changes their CSV), the template auto-detects and prompts the user: "Looks like Nykaa changed their report format — 3 columns I don't recognise. Update template?"

### 5.5 Sample saved templates (mocked for prototype)

| Template | Source pattern | Last used | Accuracy |
|---|---|---|---|
| Bandra Soap × Nykaa Settlement CSV | `^nykaa.*settlement.*\.csv$` | 4d ago | 98% (124/126 rows) |
| Bandra Soap × Amazon Sales Report | `^Amazon.*sales.*\.xlsx$` | 7d ago | 96% |
| Bandra Soap × HDFC Bank Statement CSV | `^HDFC.*statement.*\.csv$` | 1d ago | 99% |
| Bandra Soap × Vendor Payable Ledger | `^vendor.*payables.*\.xlsx$` | 14d ago | 91% |
| NXTLVL Practice × Salary Register | `^salary.*register.*\.xlsx$` | 30d ago | 100% |

---

## 6. Bank statement layout templates

Bank statements are a *different* kind of heterogeneity from spreadsheets. The schema is roughly fixed per bank, but each bank has its own layout.

### 6.1 Pre-built layouts

Shipping templates for the 7 most common Indian SMB banks:

1. **HDFC Current Account** (CSV + PDF)
   - Columns: Date · Narration · Chq/Ref No · Value Date · Withdrawal Amt · Deposit Amt · Closing Balance
   - Date format: `DD/MM/YY`
   - Debit/Credit: paired columns (not signed)
   - Header signature: `HDFC BANK Statement of Account`

2. **ICICI Current Account** (CSV + PDF)
   - Columns: S.No · Value Date · Transaction Date · Cheque Number · Transaction Remarks · Withdrawal Amount(INR) · Deposit Amount(INR) · Balance(INR)
   - Date format: `DD/MM/YYYY`
   - Header signature: `ICICI Bank · Account Statement`

3. **Axis Current/Savings** (CSV + PDF)
   - Columns: Tran Date · Chq No · Particulars · Debit · Credit · Balance · Init.Br
   - Date format: `DD-MM-YYYY`
   - Header signature: `Axis Bank Limited · Statement of Account`

4. **Kotak Current Account** (PDF + CSV)
   - Columns: Date · Description · Chq/Ref No. · Debit · Credit · Balance
   - Header signature: `Kotak Mahindra Bank · Account Statement`

5. **SBI Current/Savings** (CSV + PDF)
   - Columns: Txn Date · Value Date · Description · Ref No./Cheque No. · Debit · Credit · Balance
   - Header signature: `State Bank of India · Account Statement`

6. **Bank of Baroda Current** (PDF only)
   - Columns: Date · Narration · Chq No · Debit · Credit · Balance
   - Header signature: `Bank of Baroda · Statement`

7. **Yes Bank Current** (CSV + PDF)
   - Columns: Date · Description · Reference No · Debit · Credit · Running Balance
   - Header signature: `YES Bank Limited · Account Statement`

### 6.2 Layout structure

```ts
interface BankLayoutTemplate {
  id: string;                       // "bank-hdfc-current-v2"
  bank: string;                     // "HDFC"
  product: string;                  // "Current Account" | "Savings Account"
  formats: ("csv" | "pdf" | "xlsx")[];
  header_signature: RegExp;         // regex matching first 200 chars
  field_layout: {
    date: { column_name?: string; position?: number; format: string };
    narration: { column_name?: string; position?: number };
    debit: { column_name?: string; position?: number; sign_convention: "paired" | "signed" };
    credit: { column_name?: string; position?: number; sign_convention: "paired" | "signed" };
    reference: { column_name?: string; position?: number };
    balance: { column_name?: string; position?: number };
  };
  amount_format: { thousands_separator: string; decimal: string };
  pdf_specifics?: {
    table_extraction_mode: "lattice" | "stream";
    skip_lines_above: number;       // rows to ignore before headers
    skip_lines_below: number;
  };
}
```

### 6.3 Custom layouts

If the user's bank isn't in the pre-built set, Riko detects the unknown layout and walks the user through a one-time manual mapping. The mapping is saved as a new BankLayoutTemplate keyed to that business.

### 6.4 Match scoring

When a bank statement is uploaded, Riko scores it against every layout's `header_signature`. Top match wins, with a minimum confidence threshold of 0.75. Below that → user picks from the layout list.

---

## 7. Per-business memory

Memory is the difference between a one-shot OCR and an agent that gets smarter every time you use it.

### 7.1 What we remember (keyed per `business_id`)

**Vendor alias map**
- `"Patel Trd"` → `"Patel Traders Pvt Ltd"`
- `"NYKAA"` → `"Nykaa E-Retail Ltd"`
- `"BoxFit Logistics Co"` → `"BoxFit Logistics"` (already-normalised canonical name)

Built from: prior extractions where the user corrected the vendor name. Each correction adds an alias.

**Ledger memory per vendor category**
- `vendor_id = "patel-traders" + voucher_type = "Purchase" → ledger = "Sandalwood Raw Materials"`
- `vendor_id = "jio-fiber" + voucher_type = "Payment" → ledger = "Indirect Expenses · Communication"`
- `vendor_id = "ola-cabs" + voucher_type = "Payment" → ledger = "Indirect Expenses · Travel"`

Built from: posted vouchers in Tally + user corrections.

**HSN memory per SKU**
- `sku_name = "Sandalwood Oil Soap 100g" → hsn = "340119"`
- Built from prior posted invoices.

**GSTIN canonical set**
- The set of GSTINs we've validated before. Short-circuits portal validation on subsequent uploads.

**Saved column mappings + saved bank layouts** (see §5.4, §6.1)

**File-hash dedup cache**
- SHA-256 of every uploaded file's content. If the user uploads the same file twice (same hash), Riko warns + offers to skip.

### 7.2 How memory is built

Two paths:

1. **Implicit**: every time a user approves/posts a Riko-drafted entry, the (vendor, ledger, hsn, etc) tuple is added to memory.
2. **Explicit**: user toggles "Save as template" / "Remember this vendor" / "Always use this ledger for X".

### 7.3 Memory scope

- **Per-business** is the default (everything is keyed on `business_id`).
- **Per-CA-firm** (across multiple SMB clients) is a roadmap escalation — the CA firm wants Riko to recognise common vendors across their client book.
- **Cross-business** (Riko-global) is the highest aggregation — but raises privacy concerns. Default: off. Opt-in for anonymous learning.

### 7.4 Memory decay

Memory entries that haven't been used in 18+ months are flagged for cleanup. The user reviews and prunes. Prevents stale aliases polluting matches.

---

## 8. Confidence routing

Every extraction produces per-field confidence. The system aggregates to per-row + per-batch confidence and routes accordingly.

### 8.1 Confidence tiers

- **High ≥ 90%** average across required fields → **auto-draft** entry, queue in Entries for one-click approve
- **Medium 78-89%** → queue in Entries with **field-level review flags** (specific fields highlighted for human eyes)
- **Low < 78%** → **open in chat** for guided correction, user walks through field-by-field

### 8.2 Field-level vs row-level vs batch-level

- **Per-field confidence**: 0-1 score per extracted field
- **Row-level confidence**: weighted average of required-field confidences (vendor + amount + date weighted higher than narration)
- **Batch-level confidence**: percentile distribution across all rows (e.g., "94% rows ≥ high, 4% medium, 2% low")

### 8.3 Auto-post threshold (separate from confidence)

A high-confidence draft is still a DRAFT. The user-configurable `auto_post_threshold` (default ₹5L per voucher) determines whether a high-confidence entry is *also* auto-posted to Tally OR queued for explicit approval.

Default: auto-DRAFT but never auto-POST. User approval is always required for the prototype mockup (and for the v1 product). Auto-post is a roadmap toggle for trusted use cases.

### 8.4 Confidence display in UI

- **Entries row chip**: small green/yellow/red dot with percentage on hover
- **Voucher preview**: per-field outline colour-coded
- **Batch summary**: a stacked bar visualisation in BatchUploadTray showing high/med/low distribution

---

## 9. Pre-flight validation pipeline

After extraction but before drafting, every row passes validation gates:

### 9.1 Duplicates

- **Exact match**: same party + amount + date already exists → flag as duplicate, prompt "Skip / Replace / Keep both?"
- **Near-match**: same party + amount ± 5% + date ± 7d → flag for review

### 9.2 Date parsing

- Detect format: `DD/MM/YY` vs `MM/DD/YY` vs `YYYY-MM-DD` vs `DD-MMM-YYYY`
- Ambiguous (e.g., 03/04/2026 could be 3 April or 4 March) → check against other dates in same file for consistency, prompt user if still unclear
- Out-of-period: warn if date is > 90 days old or > 30 days in the future

### 9.3 Currency

- Detect symbol: `₹`, `$`, `€`, `AED`, `SGD` — anything non-INR triggers conversion prompt
- If conversion rate provided: convert with rate; surface in entry's narration
- If not: queue in review with "Currency mismatch — provide rate"

### 9.4 GSTIN format + validation

- 15-char regex: `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$`
- Format-invalid → fail validation immediately
- Format-valid + unfamiliar → portal validate (mock the call)
- Format-valid + in our known set → short-circuit (high confidence)

### 9.5 Required fields per UploadKind

Each UploadKind has a contract for what fields are MUST-have to draft an entry:

| UploadKind | Required fields | Can-be-blank fields |
|---|---|---|
| `bill` | vendor, amount, date | reference, GSTIN, line items |
| `invoice` | customer, amount, date, invoice_no | GSTIN, line items |
| `bank-statement` | date, narration, debit OR credit | reference, balance |
| `batch-sales` (per row) | party, amount, date, invoice_no | GSTIN, GST split |
| `purchase-order` | vendor, amount, items | terms, delivery date |

Rows missing required fields → automatic queue for manual completion.

### 9.6 Total reconcile

For documents with line items + total (most bills, invoices):
- Sum line items
- Compare to extracted total
- Tolerance: ± ₹2 (rounding)
- Beyond tolerance → flag for review

### 9.7 GST reconcile

For sales/purchase entries:
- Compute GST from taxable amount + rate
- Compare to extracted GST amount
- Tolerance: ± ₹1
- Mismatch → review flag

### 9.8 Sequence checks

For invoice batches:
- Check invoice_no sequence per series
- Gaps → flag as "missing invoice numbers between X and Y"
- Out-of-order timestamps → flag

---

## 10. Multi-file batch handling

The "drop my last quarter's folder of 47 bills" use case.

### 10.1 Input mechanisms

- **Chat paperclip** with multi-select file picker
- **Drag-and-drop onto chat** (multi-file)
- **Dedicated "Drop files" button** in Today / Entries / chat that opens BatchUploadTray
- **ZIP upload** (unpacks + recurses)
- **Folder upload** (HTML5 `webkitdirectory`)

### 10.2 BatchUploadTray UX

Modal that takes over the screen with a drop zone + per-file progress strip.

Per file row contains:
- File icon + name
- Status pill: `queued` / `extracting (X%)` / `mapped` / `extracted` / `review` / `failed`
- Confidence chip (visible once extracted)
- Quick actions: View extraction · Skip · Retry

Footer:
- "X of Y extracted"
- Distribution: "Z high · M medium · L low · F failed"
- Bulk action: "Open all in Entries" / "Cancel batch"

### 10.3 Bulk-review queue in Entries

When 10+ entries arrive from a single batch, Entries auto-switches to bulk-review mode:
- Group by batch source
- Bulk-select with checkbox column
- Bulk-approve high-confidence subset with one click
- Per-row drill-down for medium/low

### 10.4 Failure handling per file

Per-file errors don't abort the batch. Each file fails independently. Summary surfaces the failures at the end.

### 10.5 Batch summary message in chat

Once batch completes, Riko sends a summary message in chat:

> Processed your 47-file folder.
> - **41 ready to approve** (high confidence — all matched to vendors I know)
> - **4 need review** (medium confidence — fields highlighted)
> - **2 failed** (corrupt PDFs — re-upload?)
>
> Open all 45 successful in Entries → [link]

---

## 11. Error states (full coverage)

### 11.1 Per-file errors

| Error | Cause | UX |
|---|---|---|
| Corrupted file | Bad PDF/XLSX | "I couldn't open this file — re-upload?" |
| Password-protected | PDF locked | "This PDF is password-protected — share the password?" |
| Unreadable scan | OCR signal too low | "I can't read this clearly — re-scan with better lighting?" |
| Wrong file type | TXT instead of PDF | "I expected a PDF — got a text file. Continue as plain text?" |
| Empty file | 0 bytes | Skip + warn |
| Too large | >10MB | "This file is X MB — beyond our 10MB limit. Split it?" |
| Unsupported format | DOCX without table data | "I can't extract data from this format" |

### 11.2 Per-extraction errors

| Error | Cause | UX |
|---|---|---|
| No header row found | Spreadsheet without headers | "I couldn't find the header row — point me at it" |
| All low-confidence fields | OCR quality bad | "Confidence is low across the board — re-scan?" |
| Missing required fields | Bill without amount | "I'm missing the amount on this — fill in manually" |
| Currency unknown | Symbol not recognised | "Currency: ₹ / $ / €? — pick one" |

### 11.3 Per-batch errors

| Error | Cause | UX |
|---|---|---|
| All files failed | Wrong file type, all corrupt | "None of these files extracted — did you grab the right folder?" |
| Batch too large | >100 files | "100-file limit per batch — split into smaller batches" |
| Mixed file types | PDFs + spreadsheets + emails together | "Mixed batch — I'll route each file to its own pipeline" (this is fine, just inform) |

### 11.4 Permission / quota errors

| Error | Cause | UX |
|---|---|---|
| OCR quota exceeded | Provider rate limit | "Slow down a moment — I'm at my hourly OCR limit. Retry in N minutes?" |
| Tally connection lost | Backend issue | "I can't reach Tally right now — drafts saved locally; I'll post when connection returns" |

---

## 12. UI surfaces

### 12.1 Existing surfaces — extended

**Chat paperclip** (`InputBar`)
- Multi-file select
- Drag-and-drop onto chat conversation area
- After upload: routes to the appropriate procedure based on UploadKind

**Entries screen "Upload bill (OCR)" button**
- Now opens BatchUploadTray (instead of single-file OcrUpload)
- OcrUpload modal kept for single-file scan use case

### 12.2 New surfaces

**BatchUploadTray** — global modal
- Triggered by `riko:open-batch-tray` event
- Drop zone + per-file progress + bulk summary
- See §10.2

**ColumnMappingPanel** — embedded in ChatProcedureLaunch confirm card
- Renders when `spreadsheet-import` procedure is launching
- 2-column table: source col ↔ canonical field + confidence chip
- "Save as template" toggle

**BankLayoutPicker** — embedded in ChatProcedureLaunch confirm card
- Renders when `bank-statement-import` procedure is launching
- Detected layout badge + 7-bank radio + Custom option

**UploadTemplates Library** — new screen
- Two sections: column-mapping templates + bank-statement layouts
- Cards with: name, source pattern, last used, accuracy stats
- Card actions: Edit / Clone / Delete

**Settings → Upload defaults**
- Auto-post threshold
- Default ledger per category
- Default party for unknown vendors
- OCR engine choice (cosmetic select)

**Entries bulk-review mode**
- Auto-engages when 10+ batch entries unreviewed
- Group by batch source
- Bulk checkbox column
- Bulk-approve button

---

## 13. Settings additions

### 13.1 Upload defaults

```
Auto-post threshold:        [ ₹5,00,000 ] per voucher
Default ledger (purchase):  [ Sundry Creditors ▾ ]
Default ledger (sales):     [ Sundry Debtors ▾ ]
Default ledger (expense):   [ Indirect Expenses · Miscellaneous ▾ ]
Default party (unknown):    [ Cash ▾ ]
Auto-post entries < threshold:  ◯ Yes  ◉ No (always queue for review)
```

### 13.2 OCR engine

```
OCR engine:        ◉ Google Cloud Vision
                   ◯ AWS Textract
                   ◯ Tesseract (self-hosted)

For scanned PDFs:  ◉ High-accuracy mode (slower, more accurate)
                   ◯ Fast mode (lower confidence)
```

### 13.3 Storage

```
Source file retention:    [ 7 years ▾ ] (IT Act minimum)
Storage location:         ◉ Riko cloud (default)
                          ◯ Your S3 bucket
                          ◯ Your Google Drive
                          ◯ Local only (no cloud copy)
```

### 13.4 Memory

```
Per-business memory:      ◉ On (recommended)
Cross-client memory:      ◯ On (CA firms only)
Anonymous cross-business: ◯ On (helps Riko learn)
```

---

## 14. Audit log + regulatory framing

### 14.1 Per-upload audit row

```sql
CREATE TABLE upload_audit (
  id uuid PRIMARY KEY,
  uploaded_at TIMESTAMPTZ NOT NULL,
  uploaded_by_user_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  source_file_hash TEXT NOT NULL,              -- SHA-256
  source_file_name TEXT NOT NULL,
  source_file_size INT NOT NULL,
  source_file_type TEXT NOT NULL,              -- 'application/pdf' etc
  source_file_storage_url TEXT NOT NULL,        -- where the file is kept (7y retention)

  upload_kind TEXT NOT NULL,                    -- 'bill' | 'bank-statement' | ...
  extraction_engine TEXT NOT NULL,              -- 'google-cloud-vision' etc
  extraction_started_at TIMESTAMPTZ NOT NULL,
  extraction_completed_at TIMESTAMPTZ,
  extraction_duration_ms INT,

  extracted_fields_json JSONB NOT NULL,
  field_confidences_json JSONB NOT NULL,
  row_count INT,
  overall_confidence NUMERIC(3,2),

  -- Template applied
  column_mapping_template_id TEXT,
  bank_layout_template_id TEXT,

  -- Linked entries
  draft_entries_count INT,
  posted_entries_count INT,
  posted_voucher_ids JSONB,                     -- array of Tally voucher IDs

  -- Approver chain
  approved_by_user_ids JSONB,                   -- array
  approval_timestamps JSONB,

  INDEX (business_id, uploaded_at DESC),
  INDEX (source_file_hash)                      -- dedup lookups
);
```

### 14.2 GST / RBI scrutiny defence

When GST scrutiny demands proof of input claim:
- Pull `posted_voucher_id`
- Look up `upload_audit` row
- Show: original source file + extraction record + Tally voucher + approver chain
- All linked in one query path

### 14.3 7-year retention

Income Tax Act + Companies Act mandate 7-year retention of business correspondence. The original uploaded files are kept for at least 7 years (configurable, defaults to 7). Audit rows retained for the full 7 years.

### 14.4 GDPR / data privacy

- Files uploaded contain PII (party names, addresses, contact info, PAN, GSTIN)
- Stored encrypted at rest
- Per-business isolation enforced
- Right-to-delete: business owner can purge all of their data; audit rows anonymised but retained for IT/Tax compliance

---

## 15. Glossary

- **CSV** — Comma-Separated Values. Plain-text tabular format.
- **DKIM / DMARC / SPF** — Email auth (in companion templates.md doc)
- **DLT** — Distributed Ledger Technology. SMS regulatory regime in India.
- **EXIF** — Exchangeable Image File Format. Metadata in photos (camera, location, timestamp).
- **GR Note** — Goods Received Note. Doc confirming receipt of goods against a PO.
- **GSTIN** — Goods and Services Tax Identification Number. 15-char India tax ID.
- **HEIC** — High Efficiency Image Container. Apple's default image format.
- **HSN** — Harmonized System of Nomenclature. Product classification code for GST.
- **MIS** — Management Information System. Internal business reports.
- **OCR** — Optical Character Recognition. Image → text.
- **OEM** — Original Equipment Manufacturer.
- **PAN** — Permanent Account Number. India tax ID for individuals + entities.
- **PO** — Purchase Order. Outgoing order to a vendor.
- **TDL** — Tally Definition Language. Tally's data export format.
- **UTR** — Unique Transaction Reference. Bank-issued ID for an interbank transfer.

---

## Appendix · Capability summary

| Capability | Status (prototype) | Status (production roadmap) |
|---|---|---|
| PDF tier 1 extraction | mock with sample data | needs real engine (Camelot / Textract) |
| PDF tier 2 OCR | mock | needs real OCR engine |
| PDF tier 3 photo | mock | needs perspective correction lib |
| Spreadsheet sniff | mock | needs Excel + CSV parser |
| Column mapping UI | **built in prototype** | needs persistence layer |
| Bank layout templates | **built in prototype** | needs PDF table extraction config |
| Per-business memory | spec'd | needs DB schema + write path |
| Confidence routing | **built in prototype** | needs production thresholds |
| Pre-flight validation | spec'd | needs implementation |
| Multi-file batch tray | **built in prototype** | needs real upload backend |
| Bulk-review queue | **built in prototype** | needs persistence |
| Audit log | spec'd | needs DB schema + RLS |
| GST/RBI compliance | spec'd | needs legal review |
| Email parsing | spec'd | v2 |
| Tally backup parsing | spec'd | v2 |
| Audio voice memos | spec'd | v2 |

---

*End of spec. The prototype implementation covers the column-mapping + bank-layout + batch-tray + Upload Templates Library + Settings additions. Everything else in this document is the production-bound parallel build's roadmap — the same way RIKO_COMMUNICATION_TEMPLATES.md prescribes what the send-side parallel session ships.*
