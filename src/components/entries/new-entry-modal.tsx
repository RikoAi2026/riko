"use client";

/* ═══════════════════════════════════════════════════════════════
   NewEntryModal — Addendum G.

   Multi-step modal opened from the Entries screen's "New entry"
   button. Steps:
     1. Type selector — 20 voucher-type cards grouped by category,
        RBAC-filtered to what the current role can draft.
     2. Form — renders the appropriate form shell for the chosen type
        (party-doc / payment-receipt / contra / journal / inventory /
        memo). Form shells consolidated inline below.
     3. Review — read-only summary + ledger-impact preview + 3 CTAs:
        Save Draft / Submit for Approval / Post Directly (RBAC-gated).

   Form primitives (PartyPicker / LedgerPicker / etc.) are inlined as
   lightweight placeholder controls — production swaps them for real
   Tally-master autocompletes.

   See RIKO_TALLY_VOUCHER_TYPES.md for the canonical per-type spec.
   ═══════════════════════════════════════════════════════════════ */

import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  ArrowRight,
  ArrowLeft,
  Search,
  Save,
  Send,
  CheckCircle2,
  Sparkles,
  // Per-voucher-type icons (app-wide icon rule, CLAUDE.md: Lucide, never emoji)
  Receipt,
  ShoppingCart,
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowLeftRight,
  NotebookPen,
  Undo2,
  Redo2,
  Package,
  ClipboardCheck,
  PackagePlus,
  PackageMinus,
  Truck,
  Inbox,
  ArrowDownLeft,
  ArrowUpRight,
  ClipboardList,
  FileSignature,
  Wrench,
  Factory,
  Repeat2,
  Landmark,
  StickyNote,
  type LucideIcon,
} from "lucide-react";
import {
  ENTRY_TYPE_LABELS,
  ENTRY_TYPE_META,
  ENTRY_TYPE_CATEGORY_LABELS,
  type EntryType,
  type EntryTypeCategory,
} from "@/lib/data";
import {
  canEntryAction,
  canApproveAmount,
  requiredApproverForAmount,
  type Role,
} from "@/lib/rbac";
import { useRbac } from "@/lib/rbac-context";

/* Per-voucher-type Lucide icon. Lives here (not in data.ts) to keep
   the data module React-free, and because the app-wide icon rule (CLAUDE.md) mandates Lucide
   icons with semantic colour — never emoji as functional iconography.
   Directional pairs (receipt ↓ / payment ↑, material +/-, etc) make
   the in/out semantics legible at icon size. */
const VOUCHER_TYPE_ICON: Record<EntryType, LucideIcon> = {
  sales: Receipt,
  purchase: ShoppingCart,
  receipt: ArrowDownToLine,
  payment: ArrowUpFromLine,
  contra: ArrowLeftRight,
  journal: NotebookPen,
  "credit-note": Undo2,
  "debit-note": Redo2,
  "stock-journal": Package,
  "physical-stock": ClipboardCheck,
  "material-in": PackagePlus,
  "material-out": PackageMinus,
  "delivery-note": Truck,
  "receipt-note": Inbox,
  "rejection-in": ArrowDownLeft,
  "rejection-out": ArrowUpRight,
  "sales-order": ClipboardList,
  "purchase-order": FileSignature,
  "job-work-in-order": Wrench,
  "job-work-out-order": Factory,
  "reversing-journal": Repeat2,
  "bank-recon": Landmark,
  memo: StickyNote,
};

interface NewEntryModalProps {
  open: boolean;
  onClose: () => void;
}

type Step = "type" | "form" | "review";

/* Lightweight in-modal state — for the mockup we just collect what
   the user types, surface it on the review step, and toast on submit.
   Production wires this to an actual entry-draft create RPC. */
interface FormState {
  party?: string;
  date: string;
  amount?: string;
  narration?: string;
  // Per-shell fields (only used when the type's shell expects them)
  bankLedger?: string;
  fromLedger?: string;
  toLedger?: string;
  godown?: string;
  // Inline items array — common to party-doc + inventory shells
  items: { sku: string; qty: number; rate: number }[];
  // Type-specific fields keyed by field key (bill_no, delivery_date,
  // expected_return_date, against_so, reason, payment_mode, utr, etc).
  // Driven by VOUCHER_FIELDS so each voucher type surfaces exactly the
  // fields Tally expects for it.
  extra: Record<string, string>;
}

const todayIsoDate = () =>
  new Date("2026-05-27").toISOString().slice(0, 10);

/* ═══════════════════════════════════════════════════════════════
   Per-type field schema — each voucher type renders EXACTLY the
   fields Tally expects for it (correct labels, correct controls).
   This replaces the generic 6-shell rendering with type-specific
   forms. Mirrors RIKO_TALLY_VOUCHER_TYPES.md §3.
   ═══════════════════════════════════════════════════════════════ */

type FieldKind =
  | "party"          // party autocomplete (label varies: customer / vendor / job-worker)
  | "ledger"         // single ledger picker (bank / expense)
  | "from-to-ledger" // contra: two bank/cash ledger pickers
  | "amount"         // currency input
  | "text"           // free text input
  | "select"         // dropdown
  | "items"          // line-items table
  | "godown"         // godown dropdown
  | "paired-ledger"  // journal Dr/Cr lines
  | "narration";     // textarea

interface FieldDescriptor {
  kind: FieldKind;
  /** FormState key (party/amount/etc) OR an `extra` key for type-specific fields. */
  key: string;
  label: string;
  required?: boolean;
  placeholder?: string;
  options?: string[];          // for select
  ledgerCategory?: "bank" | "expense";
  showRate?: boolean;          // for items
  /** Optional date-input hint — renders the text field as a date picker. */
  asDate?: boolean;
}

/* Shorthand builders keep the schema readable. */
const f = {
  date: (): FieldDescriptor => ({ kind: "text", key: "date", label: "Date *", required: true, asDate: true }),
  party: (label: string, required = true): FieldDescriptor => ({ kind: "party", key: "party", label, required }),
  amount: (label = "Amount (₹) *", required = true): FieldDescriptor => ({ kind: "amount", key: "amount", label, required }),
  bank: (label = "Bank / cash ledger *"): FieldDescriptor => ({ kind: "ledger", key: "bankLedger", label, required: true, ledgerCategory: "bank" }),
  items: (showRate: boolean): FieldDescriptor => ({ kind: "items", key: "items", label: "Items", showRate }),
  godown: (): FieldDescriptor => ({ kind: "godown", key: "godown", label: "Godown *", required: true }),
  contra: (): FieldDescriptor => ({ kind: "from-to-ledger", key: "fromToLedger", label: "" }),
  journal: (): FieldDescriptor => ({ kind: "paired-ledger", key: "journalLines", label: "Ledger lines (debit + credit must balance)" }),
  text: (key: string, label: string, placeholder?: string, asDate?: boolean): FieldDescriptor => ({ kind: "text", key, label, placeholder, asDate }),
  select: (key: string, label: string, options: string[]): FieldDescriptor => ({ kind: "select", key, label, options }),
  narration: (required = false, placeholder = "Optional notes"): FieldDescriptor => ({ kind: "narration", key: "narration", label: required ? "Narration *" : "Narration", required, placeholder }),
};

const PAYMENT_MODES = ["Cash", "Cheque", "NEFT", "RTGS", "IMPS", "UPI", "Card"];

export const VOUCHER_FIELDS: Record<EntryType, FieldDescriptor[]> = {
  sales: [
    f.date(),
    f.party("Customer / party *"),
    f.text("place_of_supply", "Place of supply", "Auto from party state · drives CGST+SGST vs IGST"),
    f.items(true),
    f.text("discount", "Discount % (optional)", "0"),
    f.text("terms", "Payment terms (optional)", "Net 30 / 50% advance / etc"),
    f.narration(),
  ],
  purchase: [
    f.date(),
    f.text("bill_no", "Vendor bill no *", "Vendor's own bill number"),
    f.text("bill_date", "Bill date *", undefined, true),
    f.party("Vendor / supplier *"),
    f.items(true),
    f.text("tds_section", "TDS section (optional)", "194Q / 194J / 194C …"),
    f.narration(),
  ],
  receipt: [
    f.date(),
    f.party("Customer / party *"),
    f.amount("Amount received (₹) *"),
    f.select("payment_mode", "Payment mode *", PAYMENT_MODES),
    f.bank("Deposited to bank *"),
    f.text("utr", "UTR / reference (optional)", "For NEFT / RTGS / IMPS"),
    f.text("against_invoices", "Against invoice(s) (optional)", "FIFO-matched if blank"),
    f.narration(),
  ],
  payment: [
    f.date(),
    f.party("Vendor / payee *"),
    f.amount("Amount paid (₹) *"),
    f.select("payment_mode", "Payment mode *", PAYMENT_MODES),
    f.bank("Paid from bank *"),
    f.text("utr", "UTR / reference (optional)", "For NEFT / RTGS / IMPS"),
    f.text("tds_section", "TDS deduction section (optional)", "194Q / 194J / 194C …"),
    f.text("against_bills", "Against bill(s) (optional)", "FIFO-matched if blank"),
    f.narration(),
  ],
  contra: [
    f.date(),
    f.contra(),
    f.amount(),
    f.select("mode", "Mode *", ["Bank transfer", "Cheque deposit", "Cash deposit", "Cash withdrawal"]),
    f.text("reference", "Reference (optional)", "Cheque no / UTR"),
    f.narration(),
  ],
  journal: [
    f.date(),
    f.journal(),
    f.narration(true, "Why this adjustment? (mandatory for journals — auditor requirement)"),
  ],
  "credit-note": [
    f.date(),
    f.party("Customer / party *"),
    f.text("original_invoice_ref", "Original invoice ref *", "The Sales voucher being reversed"),
    f.select("reason", "Reason *", ["Sales return", "Discount given", "Rate revision", "Damaged goods", "Other"]),
    f.items(true),
    f.narration(),
  ],
  "debit-note": [
    f.date(),
    f.party("Vendor / supplier *"),
    f.text("original_bill_ref", "Original bill ref *", "The Purchase voucher being reversed"),
    f.select("reason", "Reason *", ["Purchase return", "Discount received", "Rate revision", "Short delivery", "Other"]),
    f.items(true),
    f.narration(),
  ],
  "stock-journal": [
    f.date(),
    f.select("movement_type", "Movement type *", ["Inter-godown transfer", "Material consumption", "Production output"]),
    { kind: "godown", key: "godown", label: "Source godown *", required: true },
    f.text("destination_godown", "Destination godown", "For transfers / production"),
    f.items(false),
    f.narration(),
  ],
  "physical-stock": [
    f.date(),
    f.godown(),
    f.items(false),
    f.select("variance_treatment", "Variance treatment *", ["Write-off (loss)", "Discrepancy account", "Adjust opening"]),
    f.narration(true, "Count context — auditor requirement (who counted, when, why)"),
  ],
  "material-in": [
    f.date(),
    f.party("Job worker (returning material) *"),
    f.text("original_material_out_ref", "Original Material Out ref *", "Links to when we sent the material"),
    f.items(false),
    f.narration(),
  ],
  "material-out": [
    f.date(),
    f.party("Job worker (receiving material) *"),
    f.text("expected_return_date", "Expected return date (optional)", undefined, true),
    f.items(false),
    f.narration(),
  ],
  "delivery-note": [
    f.date(),
    f.party("Customer / party *"),
    f.text("against_sales_order", "Against sales order (optional)", "Link to the SO if it exists"),
    f.items(false),
    f.text("lr_no", "Lorry receipt no (optional)"),
    f.text("vehicle_no", "Vehicle no (optional)"),
    f.text("eway_bill_no", "E-way bill no (optional)", "Required above ₹50K"),
    f.narration(),
  ],
  "receipt-note": [
    f.date(),
    f.party("Vendor / supplier *"),
    f.text("against_purchase_order", "Against purchase order (optional)", "Link to the PO if it exists"),
    f.items(false),
    f.select("quality_check", "Quality check (optional)", ["Pass", "Partial", "Fail", "Pending"]),
    f.narration(),
  ],
  "rejection-in": [
    f.date(),
    f.party("Customer / party *"),
    f.text("against_delivery", "Against original delivery (optional)", "Original DN / invoice"),
    f.items(false),
    f.narration(),
  ],
  "rejection-out": [
    f.date(),
    f.party("Vendor / supplier *"),
    f.text("against_receipt", "Against original receipt (optional)", "Original GRN / bill"),
    f.items(false),
    f.narration(),
  ],
  "sales-order": [
    f.date(),
    f.party("Customer / party *"),
    f.items(true),
    f.text("delivery_date", "Expected delivery date *", undefined, true),
    f.text("payment_terms", "Payment terms (optional)", "Net 30 / 50% advance / etc"),
    f.narration(),
  ],
  "purchase-order": [
    f.date(),
    f.party("Vendor / supplier *"),
    f.items(true),
    f.text("delivery_date", "Expected delivery date *", undefined, true),
    f.text("payment_terms", "Payment terms (optional)"),
    f.narration(),
  ],
  "job-work-in-order": [
    f.date(),
    f.party("Principal (gave us the work) *"),
    f.items(false),
    f.text("expected_completion", "Expected completion date (optional)", undefined, true),
    f.narration(),
  ],
  "job-work-out-order": [
    f.date(),
    f.party("Job worker (we send to) *"),
    f.items(false),
    f.text("expected_return_date", "Expected return date (optional)", undefined, true),
    f.narration(),
  ],
  "reversing-journal": [
    f.date(),
    f.journal(),
    f.text("reversal_date", "Auto-reverse on *", "The date this entry reverses itself", true),
    f.narration(true, "Why this accrual / provision? (mandatory)"),
  ],
  "bank-recon": [
    f.date(),
    f.narration(true, "Reconciliation note (Riko-generated — usually auto-filled)"),
  ],
  memo: [
    f.date(),
    f.party("Related party (optional)", false),
    f.amount("Reference amount (₹, optional)", false),
    f.narration(true, "What are you tracking? (this IS the voucher — handshakes, reminders, pre-decisions)"),
  ],
};

export function NewEntryModal({ open, onClose }: NewEntryModalProps) {
  const { role } = useRbac();
  const [step, setStep] = useState<Step>("type");
  const [selectedType, setSelectedType] = useState<EntryType | null>(null);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<FormState>({
    date: todayIsoDate(),
    items: [],
    extra: {},
  });

  const reset = () => {
    setStep("type");
    setSelectedType(null);
    setSearch("");
    setForm({ date: todayIsoDate(), items: [], extra: {} });
  };

  const handleClose = () => {
    onClose();
    setTimeout(reset, 250);
  };

  const handleTypePick = (t: EntryType) => {
    setSelectedType(t);
    setStep("form");
  };

  const handleNext = () => {
    if (step === "form") setStep("review");
  };

  const handleBack = () => {
    if (step === "review") setStep("form");
    else if (step === "form") {
      setSelectedType(null);
      setStep("type");
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-[100]"
            style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(4px)" }}
            onClick={handleClose}
          />
          <motion.div
            initial={{ y: 24, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 24, opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-4"
          >
            <div
              className="rounded-xl flex flex-col w-full overflow-hidden"
              style={{
                maxWidth: 760,
                maxHeight: "88vh",
                background: "var(--bg-secondary)",
                border: "1px solid var(--border)",
                boxShadow: "0 24px 64px rgba(0,0,0,0.32)",
              }}
            >
              <Header
                step={step}
                selectedType={selectedType}
                onClose={handleClose}
                onBack={handleBack}
              />
              <div className="flex-1 overflow-y-auto">
                {step === "type" && (
                  <TypeSelector
                    role={role}
                    search={search}
                    onSearchChange={setSearch}
                    onPick={handleTypePick}
                  />
                )}
                {step === "form" && selectedType && (
                  <VoucherForm
                    type={selectedType}
                    form={form}
                    onChange={setForm}
                  />
                )}
                {step === "review" && selectedType && (
                  <ReviewStep
                    type={selectedType}
                    form={form}
                    role={role}
                  />
                )}
              </div>
              {step !== "type" && selectedType && (
                <Footer
                  step={step}
                  type={selectedType}
                  form={form}
                  role={role}
                  onBack={handleBack}
                  onNext={handleNext}
                  onClose={handleClose}
                />
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

/* ═══════════════════════════════════════════════════════════════
   HEADER
   ═══════════════════════════════════════════════════════════════ */

function Header({
  step,
  selectedType,
  onClose,
  onBack,
}: {
  step: Step;
  selectedType: EntryType | null;
  onClose: () => void;
  onBack: () => void;
}) {
  const stepLabel = step === "type" ? "Choose voucher type" : ENTRY_TYPE_LABELS[selectedType!];
  const stepSub =
    step === "type"
      ? "Pick what kind of entry to create"
      : step === "form"
        ? "Fill the voucher details"
        : "Review before submit";

  return (
    <div
      className="flex items-center justify-between gap-3 px-5 py-4"
      style={{
        borderBottom: "1px solid var(--border)",
        background: "color-mix(in srgb, var(--green) 5%, var(--bg-secondary))",
      }}
    >
      <div className="flex items-center gap-3 min-w-0">
        {step !== "type" && (
          <button
            onClick={onBack}
            className="flex items-center justify-center w-8 h-8 rounded-md cursor-pointer flex-shrink-0"
            style={{ color: "var(--text-3)" }}
            aria-label="Back"
          >
            <ArrowLeft size={16} />
          </button>
        )}
        <div className="min-w-0">
          <h3
            className="text-[14px] font-bold leading-tight flex items-center gap-1.5"
            style={{
              color: "var(--text-1)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            {selectedType && step !== "type" && (() => {
              const Icon = VOUCHER_TYPE_ICON[selectedType];
              return <Icon size={15} style={{ color: "var(--green)", flexShrink: 0 }} aria-hidden />;
            })()}
            {stepLabel}
          </h3>
          <p
            className="text-[12px] mt-0.5"
            style={{ color: "var(--text-3)" }}
          >
            {stepSub}
            {step !== "type" && selectedType && (
              <>
                <span style={{ color: "var(--text-4)" }}> · </span>
                <span style={{ color: "var(--text-3)" }}>
                  Voucher series:{" "}
                  <code
                    className="text-[12px] px-1 py-0.5 rounded"
                    style={{
                      background:
                        "color-mix(in srgb, var(--text-3) 8%, transparent)",
                      color: "var(--text-3)",
                    }}
                  >
                    {ENTRY_TYPE_META[selectedType].prefix}/26-27/####
                  </code>
                </span>
              </>
            )}
          </p>
        </div>
      </div>
      <button
        onClick={onClose}
        className="flex items-center justify-center w-8 h-8 rounded-md cursor-pointer flex-shrink-0"
        style={{ color: "var(--text-3)" }}
        aria-label="Close"
      >
        <X size={16} />
      </button>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   TYPE SELECTOR (step 1)
   ═══════════════════════════════════════════════════════════════ */

function TypeSelector({
  role,
  search,
  onSearchChange,
  onPick,
}: {
  role: Role;
  search: string;
  onSearchChange: (v: string) => void;
  onPick: (t: EntryType) => void;
}) {
  const allTypes = useMemo(() => Object.keys(ENTRY_TYPE_META) as EntryType[], []);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTypes.filter((t) => {
      const meta = ENTRY_TYPE_META[t];
      const label = ENTRY_TYPE_LABELS[t];
      if (!q) return true;
      return (
        label.toLowerCase().includes(q) ||
        meta.description.toLowerCase().includes(q) ||
        t.toLowerCase().includes(q)
      );
    });
  }, [allTypes, search]);

  const grouped: Record<EntryTypeCategory, EntryType[]> = {
    accounting: [],
    inventory: [],
    order: [],
    other: [],
  };
  filtered.forEach((t) => grouped[ENTRY_TYPE_META[t].category].push(t));

  return (
    <div className="p-5 flex flex-col gap-5">
      <div
        className="flex items-center gap-2 rounded-md px-3 py-2"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
        }}
      >
        <Search size={14} style={{ color: "var(--text-4)" }} />
        <input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search voucher types..."
          className="flex-1 text-[12px] bg-transparent outline-none"
          style={{ color: "var(--text-1)" }}
        />
      </div>

      {(Object.keys(grouped) as EntryTypeCategory[]).map((cat) => {
        const types = grouped[cat];
        if (types.length === 0) return null;
        return (
          <section key={cat}>
            <div className="flex items-center gap-2 mb-2">
              <h4
                className="text-[12px] uppercase tracking-wider font-bold"
                style={{ color: "var(--text-4)" }}
              >
                {ENTRY_TYPE_CATEGORY_LABELS[cat]}
              </h4>
              <span
                className="text-[12px]"
                style={{ color: "var(--text-4)" }}
              >
                · {types.length}
              </span>
            </div>
            <div
              className="grid gap-2"
              style={{
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              }}
            >
              {types.map((t) => {
                const meta = ENTRY_TYPE_META[t];
                const Icon = VOUCHER_TYPE_ICON[t];
                const canDraft = canEntryAction(role, t, "draft");
                return (
                  <button
                    key={t}
                    onClick={() => canDraft && onPick(t)}
                    disabled={!canDraft}
                    className="text-left rounded-md p-3 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                    style={{
                      background: "var(--bg-surface)",
                      border: "1px solid var(--border)",
                    }}
                    onMouseEnter={(e) => {
                      if (canDraft)
                        (e.currentTarget as HTMLElement).style.borderColor =
                          "var(--green)";
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLElement).style.borderColor =
                        "var(--border)";
                    }}
                    title={canDraft ? meta.description : "Your role can't draft this type"}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <span
                        className="flex items-center justify-center rounded-md flex-shrink-0"
                        style={{
                          width: 26,
                          height: 26,
                          background: "color-mix(in srgb, var(--green) 12%, transparent)",
                        }}
                        aria-hidden
                      >
                        <Icon size={15} style={{ color: "var(--green)" }} />
                      </span>
                      <span
                        className="text-[12.5px] font-bold leading-tight"
                        style={{ color: "var(--text-1)" }}
                      >
                        {ENTRY_TYPE_LABELS[t]}
                      </span>
                    </div>
                    <p
                      className="text-[12px] leading-snug mb-1.5"
                      style={{ color: "var(--text-3)" }}
                    >
                      {meta.description}
                    </p>
                    <p
                      className="text-[12px] italic"
                      style={{ color: "var(--text-4)" }}
                    >
                      {meta.routesTo}
                    </p>
                    {!canDraft && (
                      <p
                        className="text-[12px] mt-1.5 font-semibold"
                        style={{ color: "var(--red)" }}
                      >
                        Not permitted for your role
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
      {filtered.length === 0 && (
        <p
          className="text-[12px] text-center italic py-6"
          style={{ color: "var(--text-4)" }}
        >
          No voucher types match "{search}".
        </p>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   VOUCHER FORM (step 2) — renders the right shell per type
   ═══════════════════════════════════════════════════════════════ */

function VoucherForm({
  type,
  form,
  onChange,
}: {
  type: EntryType;
  form: FormState;
  onChange: (f: FormState) => void;
}) {
  const fields = VOUCHER_FIELDS[type];
  return (
    <div className="p-5 flex flex-col gap-3">
      {/* Per-type field schema — each voucher type renders exactly its
          own fields with correct labels (Tally-faithful). */}
      {fields.map((field) => (
        <FieldRenderer
          key={field.key}
          field={field}
          form={form}
          onChange={onChange}
        />
      ))}

      {/* Live approval routing hint */}
      <ApprovalRoutingHint amount={parseAmount(form, type)} />

      {/* Live ledger impact preview */}
      <LedgerImpactPreview type={type} form={form} />
    </div>
  );
}

/* Renders a single field per its descriptor. Common fields (date,
   party, amount, bankLedger, fromLedger, toLedger, godown, items,
   narration) map to dedicated FormState slots; everything else lands
   in form.extra keyed by the descriptor's key. */
function FieldRenderer({
  field,
  form,
  onChange,
}: {
  field: FieldDescriptor;
  form: FormState;
  onChange: (f: FormState) => void;
}) {
  const setExtra = (key: string, v: string) =>
    onChange({ ...form, extra: { ...form.extra, [key]: v } });

  const inputStyle = {
    color: "var(--text-1)",
    background: "var(--bg-surface)",
    border: "1px solid var(--border)",
  } as const;

  switch (field.kind) {
    case "party":
      return (
        <FormField label={field.label}>
          <PartyPicker
            value={form.party}
            onChange={(v) => onChange({ ...form, party: v })}
          />
        </FormField>
      );

    case "ledger":
      return (
        <FormField label={field.label}>
          <LedgerPicker
            value={form.bankLedger}
            onChange={(v) => onChange({ ...form, bankLedger: v })}
            category={field.ledgerCategory ?? "bank"}
          />
        </FormField>
      );

    case "from-to-ledger":
      return (
        <>
          <FormField label="From bank / cash ledger *">
            <LedgerPicker
              value={form.fromLedger}
              onChange={(v) => onChange({ ...form, fromLedger: v })}
              category="bank"
            />
          </FormField>
          <FormField label="To bank / cash ledger *">
            <LedgerPicker
              value={form.toLedger}
              onChange={(v) => onChange({ ...form, toLedger: v })}
              category="bank"
            />
          </FormField>
        </>
      );

    case "amount":
      return (
        <FormField label={field.label}>
          <input
            type="text"
            inputMode="decimal"
            placeholder="0"
            value={form.amount ?? ""}
            onChange={(e) => onChange({ ...form, amount: e.target.value })}
            className="w-full text-[12px] tabular-nums bg-transparent outline-none px-3 py-2 rounded-md"
            style={{ ...inputStyle, fontFamily: "'Space Grotesk', sans-serif" }}
          />
        </FormField>
      );

    case "godown":
      return (
        <FormField label={field.label}>
          <select
            value={form.godown ?? ""}
            onChange={(e) => onChange({ ...form, godown: e.target.value })}
            className="w-full text-[12px] bg-transparent outline-none px-3 py-2 rounded-md cursor-pointer"
            style={inputStyle}
          >
            <option value="">Pick a godown…</option>
            <option>Mumbai Central Godown</option>
            <option>Pune Godown</option>
            <option>Bangalore Godown</option>
          </select>
        </FormField>
      );

    case "items":
      return (
        <ItemsTable
          items={form.items}
          onChange={(items) => onChange({ ...form, items })}
          showRate={field.showRate ?? false}
        />
      );

    case "paired-ledger":
      return (
        <FormField label={field.label}>
          <div className="flex flex-col gap-2">
            <input
              type="text"
              placeholder="Debit ledger · amount"
              value={form.extra["jv_debit"] ?? ""}
              onChange={(e) => setExtra("jv_debit", e.target.value)}
              className="w-full text-[12px] bg-transparent outline-none px-3 py-2 rounded-md"
              style={inputStyle}
            />
            <input
              type="text"
              placeholder="Credit ledger · amount"
              value={form.extra["jv_credit"] ?? ""}
              onChange={(e) => setExtra("jv_credit", e.target.value)}
              className="w-full text-[12px] bg-transparent outline-none px-3 py-2 rounded-md"
              style={inputStyle}
            />
            <button
              type="button"
              className="self-start text-[12px] font-semibold cursor-pointer hover:underline"
              style={{ color: "var(--green)" }}
            >
              + Add another line
            </button>
          </div>
        </FormField>
      );

    case "select":
      return (
        <FormField label={field.label}>
          <select
            value={form.extra[field.key] ?? ""}
            onChange={(e) => setExtra(field.key, e.target.value)}
            className="w-full text-[12px] bg-transparent outline-none px-3 py-2 rounded-md cursor-pointer"
            style={inputStyle}
          >
            <option value="">Select…</option>
            {field.options?.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </FormField>
      );

    case "narration":
      return (
        <FormField label={field.label}>
          <textarea
            rows={3}
            placeholder={field.placeholder ?? "Optional notes"}
            value={form.narration ?? ""}
            onChange={(e) => onChange({ ...form, narration: e.target.value })}
            className="w-full text-[12px] bg-transparent outline-none px-3 py-2 rounded-md resize-none"
            style={inputStyle}
          />
        </FormField>
      );

    case "text":
    default: {
      // The shared Date field is a "text" descriptor with key "date" +
      // asDate — route it to the dedicated form.date slot. Every other
      // text/date field lands in form.extra.
      const isDate = field.key === "date";
      const value = isDate ? form.date : form.extra[field.key] ?? "";
      const onValue = (v: string) =>
        isDate ? onChange({ ...form, date: v }) : setExtra(field.key, v);
      return (
        <FormField label={field.label}>
          <input
            type={field.asDate ? "date" : "text"}
            placeholder={field.placeholder}
            value={value}
            onChange={(e) => onValue(e.target.value)}
            className="w-full text-[12px] bg-transparent outline-none px-3 py-2 rounded-md"
            style={inputStyle}
          />
        </FormField>
      );
    }
  }
}

/* ═══════════════════════════════════════════════════════════════
   REVIEW STEP (step 3)
   ═══════════════════════════════════════════════════════════════ */

function ReviewStep({
  type,
  form,
  role,
}: {
  type: EntryType;
  form: FormState;
  role: Role;
}) {
  const amount = parseAmount(form, type);
  const requiredApprover = requiredApproverForAmount(amount);
  const canSelfApprove = canApproveAmount(role, amount);
  const canPost = canEntryAction(role, type, "post");

  return (
    <div className="p-5 flex flex-col gap-4">
      <div
        className="rounded-md p-3 flex items-center gap-2"
        style={{
          background: "color-mix(in srgb, var(--green) 6%, transparent)",
          border: "1px solid color-mix(in srgb, var(--green) 24%, transparent)",
        }}
      >
        <CheckCircle2 size={14} style={{ color: "var(--green)" }} />
        <p
          className="text-[12px]"
          style={{ color: "var(--text-2)" }}
        >
          <strong>Review before saving.</strong> Once you submit for approval,
          edits route through the maker-checker chain.
        </p>
      </div>

      <div
        className="rounded-md overflow-hidden"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
        }}
      >
        <ReviewRow label="Voucher type" value={ENTRY_TYPE_LABELS[type]} />
        <ReviewRow label="Date" value={form.date} />
        <ReviewRow label="Party" value={form.party ?? "—"} />
        <ReviewRow
          label="Amount"
          value={amount > 0 ? `₹${amount.toLocaleString("en-IN")}` : "—"}
          highlight
        />
        <ReviewRow label="Narration" value={form.narration ?? "—"} />
      </div>

      <LedgerImpactPreview type={type} form={form} />

      <div
        className="rounded-md p-3"
        style={{
          background: "color-mix(in srgb, var(--blue) 6%, transparent)",
          border: "1px solid color-mix(in srgb, var(--blue) 24%, transparent)",
        }}
      >
        <p
          className="text-[12px] uppercase tracking-wider font-bold mb-1"
          style={{ color: "var(--blue)" }}
        >
          Approval routing
        </p>
        <p className="text-[12px]" style={{ color: "var(--text-2)" }}>
          Amount tier: <strong>{requiredApprover}</strong>
          {canSelfApprove && (
            <span style={{ color: "var(--text-3)" }}>
              {" "}· You meet this threshold yourself
            </span>
          )}
          {canPost && canSelfApprove && (
            <span
              className="ml-2 text-[12px] font-semibold"
              style={{ color: "var(--green)" }}
            >
              · Eligible to post directly
            </span>
          )}
        </p>
      </div>
    </div>
  );
}

function ReviewRow({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div
      className="flex items-center justify-between gap-2 px-3 py-2"
      style={{ borderBottom: "1px solid var(--border)" }}
    >
      <span
        className="text-[12px] uppercase tracking-wider font-bold"
        style={{ color: "var(--text-4)" }}
      >
        {label}
      </span>
      <span
        className="text-[12px] font-semibold tabular-nums text-right"
        style={{
          color: highlight ? "var(--green)" : "var(--text-1)",
          fontFamily: highlight ? "'Space Grotesk', sans-serif" : undefined,
        }}
      >
        {value}
      </span>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   FOOTER — CTAs
   ═══════════════════════════════════════════════════════════════ */

function Footer({
  step,
  type,
  form,
  role,
  onBack,
  onNext,
  onClose,
}: {
  step: Step;
  type: EntryType;
  form: FormState;
  role: Role;
  onBack: () => void;
  onNext: () => void;
  onClose: () => void;
}) {
  const amount = parseAmount(form, type);
  const canSelfApprove = canApproveAmount(role, amount);
  const canPostType = canEntryAction(role, type, "post");
  const canPostDirectly = canPostType && canSelfApprove;

  const handleSaveDraft = () => {
    window.dispatchEvent(
      new CustomEvent("riko:toast", {
        detail: `Draft saved · ${ENTRY_TYPE_LABELS[type]}${form.party ? " · " + form.party : ""}`,
      }),
    );
    onClose();
  };

  const handleSubmit = () => {
    window.dispatchEvent(
      new CustomEvent("riko:toast", {
        detail: `Submitted for approval · routes to ${requiredApproverForAmount(amount)}`,
      }),
    );
    onClose();
  };

  const handlePost = () => {
    const prefix = ENTRY_TYPE_META[type].prefix;
    window.dispatchEvent(
      new CustomEvent("riko:toast", {
        detail: `Posted to Tally · ${prefix}/26-27/${Math.floor(Math.random() * 9000 + 1000)}`,
      }),
    );
    onClose();
  };

  return (
    <div
      className="flex items-center justify-between gap-3 px-5 py-3"
      style={{
        borderTop: "1px solid var(--border)",
        background: "var(--bg-secondary)",
      }}
    >
      <button
        onClick={onBack}
        className="text-[12px] font-medium px-3 py-2 rounded-md cursor-pointer"
        style={{ color: "var(--text-3)" }}
      >
        Back
      </button>
      <div className="flex items-center gap-2">
        {step === "form" && (
          <button
            onClick={onNext}
            className="flex items-center gap-1.5 text-[12px] font-semibold px-4 py-2 rounded-md cursor-pointer"
            style={{ background: "var(--text-1)", color: "var(--bg-surface)" }}
          >
            Review
            <ArrowRight size={12} />
          </button>
        )}
        {step === "review" && (
          <>
            <button
              onClick={handleSaveDraft}
              className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-md cursor-pointer"
              style={{
                color: "var(--text-2)",
                background: "transparent",
                border: "1px solid var(--border)",
              }}
            >
              <Save size={11} />
              Save draft
            </button>
            <button
              onClick={handleSubmit}
              className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-md cursor-pointer"
              style={{
                background: "color-mix(in srgb, var(--green) 14%, transparent)",
                color: "var(--green)",
                border: "1px solid color-mix(in srgb, var(--green) 32%, transparent)",
              }}
            >
              <Send size={11} />
              Submit for approval
            </button>
            {canPostDirectly && (
              <button
                onClick={handlePost}
                className="flex items-center gap-1.5 text-[12px] font-semibold px-4 py-2 rounded-md cursor-pointer"
                style={{ background: "var(--text-1)", color: "var(--bg-surface)" }}
                title="Your role + amount qualify you to skip the queue"
              >
                <Sparkles size={11} />
                Post directly
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   PRIMITIVES (inlined)
   ═══════════════════════════════════════════════════════════════ */

function FormField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label
        className="text-[12px] uppercase tracking-wider font-bold"
        style={{ color: "var(--text-4)" }}
      >
        {label}
      </label>
      {children}
    </div>
  );
}

function PartyPicker({
  value,
  onChange,
}: {
  value?: string;
  onChange: (v: string) => void;
}) {
  return (
    <input
      type="text"
      placeholder="Type to search Tally party master…"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      className="w-full text-[12px] bg-transparent outline-none px-3 py-2 rounded-md"
      style={{
        color: "var(--text-1)",
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
      }}
    />
  );
}

function LedgerPicker({
  value,
  onChange,
  category,
}: {
  value?: string;
  onChange: (v: string) => void;
  category?: "bank" | "expense" | "any";
}) {
  return (
    <select
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      className="w-full text-[12px] bg-transparent outline-none px-3 py-2 rounded-md cursor-pointer"
      style={{
        color: "var(--text-1)",
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
      }}
    >
      <option value="">
        {category === "bank" ? "Pick a bank ledger…" : "Pick a ledger…"}
      </option>
      {category === "bank" ? (
        <>
          <option>HDFC Bank — Current 4521</option>
          <option>ICICI Bank — Current 8912</option>
          <option>Axis Bank — Current 1245</option>
          <option>Kotak Bank — Current 6783</option>
          <option>Cash in Hand</option>
        </>
      ) : (
        <>
          <option>Sundry Debtors</option>
          <option>Sundry Creditors</option>
          <option>Indirect Expenses · Communication</option>
          <option>Indirect Expenses · Travel</option>
          <option>Indirect Expenses · Office Rent</option>
          <option>Direct Expenses · Raw Materials</option>
        </>
      )}
    </select>
  );
}

function ItemsTable({
  items,
  onChange,
  showRate,
}: {
  items: FormState["items"];
  onChange: (items: FormState["items"]) => void;
  showRate: boolean;
}) {
  const addRow = () => onChange([...items, { sku: "", qty: 1, rate: 0 }]);
  const updateRow = (i: number, patch: Partial<FormState["items"][number]>) => {
    onChange(items.map((row, idx) => (idx === i ? { ...row, ...patch } : row)));
  };
  const removeRow = (i: number) =>
    onChange(items.filter((_, idx) => idx !== i));

  return (
    <FormField label="Items">
      <div
        className="rounded-md overflow-hidden"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
        }}
      >
        {items.length === 0 ? (
          <p
            className="text-[12px] text-center italic px-3 py-4"
            style={{ color: "var(--text-4)" }}
          >
            No items yet · click below to add the first row
          </p>
        ) : (
          <div className="flex flex-col">
            {items.map((row, i) => (
              <div
                key={i}
                className="grid gap-2 px-3 py-2"
                style={{
                  gridTemplateColumns: showRate ? "2fr 1fr 1fr auto" : "2fr 1fr auto",
                  borderBottom: i < items.length - 1 ? "1px solid var(--border)" : undefined,
                }}
              >
                <input
                  type="text"
                  placeholder="SKU or item name"
                  value={row.sku}
                  onChange={(e) => updateRow(i, { sku: e.target.value })}
                  className="text-[12px] bg-transparent outline-none px-2 py-1 rounded"
                  style={{
                    color: "var(--text-1)",
                    background: "var(--bg-primary)",
                  }}
                />
                <input
                  type="number"
                  placeholder="Qty"
                  value={row.qty || ""}
                  onChange={(e) => updateRow(i, { qty: Number(e.target.value) })}
                  className="text-[12px] bg-transparent outline-none px-2 py-1 rounded tabular-nums text-right"
                  style={{
                    color: "var(--text-1)",
                    background: "var(--bg-primary)",
                  }}
                />
                {showRate && (
                  <input
                    type="number"
                    placeholder="Rate"
                    value={row.rate || ""}
                    onChange={(e) => updateRow(i, { rate: Number(e.target.value) })}
                    className="text-[12px] bg-transparent outline-none px-2 py-1 rounded tabular-nums text-right"
                    style={{
                      color: "var(--text-1)",
                      background: "var(--bg-primary)",
                    }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => removeRow(i)}
                  className="text-[12px] font-semibold cursor-pointer"
                  style={{ color: "var(--red)" }}
                  aria-label="Remove row"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={addRow}
        className="self-start mt-1 text-[12px] font-semibold cursor-pointer hover:underline"
        style={{ color: "var(--green)" }}
      >
        + Add item row
      </button>
    </FormField>
  );
}

function ApprovalRoutingHint({ amount }: { amount: number }) {
  if (amount <= 0) return null;
  const required = requiredApproverForAmount(amount);
  const tierLabel =
    required === "any"
      ? "Any qualified approver"
      : required === "accounts"
        ? "Accounts or above"
        : required === "accounts-head"
          ? "Accounts-Head or above"
          : "Admin only";
  return (
    <div
      className="rounded-md px-3 py-2 flex items-center gap-2"
      style={{
        background: "color-mix(in srgb, var(--blue) 6%, transparent)",
        border: "1px solid color-mix(in srgb, var(--blue) 24%, transparent)",
      }}
    >
      <Sparkles size={11} style={{ color: "var(--blue)" }} />
      <p className="text-[12px]" style={{ color: "var(--text-2)" }}>
        Routes to:{" "}
        <strong style={{ color: "var(--blue)" }}>{tierLabel}</strong>
        <span style={{ color: "var(--text-4)" }}> · </span>
        <span style={{ color: "var(--text-3)" }}>
          amount tier ₹{amount.toLocaleString("en-IN")}
        </span>
      </p>
    </div>
  );
}

function LedgerImpactPreview({
  type,
  form,
}: {
  type: EntryType;
  form: FormState;
}) {
  const amount = parseAmount(form, type);
  if (amount <= 0) return null;

  // Build a per-type sample ledger impact. Production would compute
  // from real-time form state + Tally ledger master.
  const lines = computeLedgerImpact(type, form, amount);
  if (lines.length === 0) return null;

  return (
    <div
      className="rounded-md overflow-hidden"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
      }}
    >
      <div
        className="px-3 py-2"
        style={{
          background: "var(--bg-primary)",
          borderBottom: "1px solid var(--border)",
        }}
      >
        <p
          className="text-[12px] uppercase tracking-wider font-bold"
          style={{ color: "var(--text-4)" }}
        >
          Ledger impact preview
        </p>
      </div>
      <table className="w-full text-[12px]">
        <thead>
          <tr style={{ background: "var(--bg-primary)" }}>
            <th
              className="text-left px-3 py-1.5 font-semibold"
              style={{ color: "var(--text-4)" }}
            >
              Ledger
            </th>
            <th
              className="text-right px-3 py-1.5 font-semibold"
              style={{ color: "var(--text-4)" }}
            >
              Debit
            </th>
            <th
              className="text-right px-3 py-1.5 font-semibold"
              style={{ color: "var(--text-4)" }}
            >
              Credit
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} style={{ borderTop: "1px solid var(--border)" }}>
              <td className="px-3 py-1.5" style={{ color: "var(--text-2)" }}>
                {l.ledger}
              </td>
              <td
                className="px-3 py-1.5 text-right tabular-nums"
                style={{ color: l.debit ? "var(--text-1)" : "var(--text-4)" }}
              >
                {l.debit ? `₹${l.debit.toLocaleString("en-IN")}` : ""}
              </td>
              <td
                className="px-3 py-1.5 text-right tabular-nums"
                style={{ color: l.credit ? "var(--text-1)" : "var(--text-4)" }}
              >
                {l.credit ? `₹${l.credit.toLocaleString("en-IN")}` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ─── Helpers ────────────────────────────────────────────────── */

function parseAmount(form: FormState, type: EntryType): number {
  if (form.amount) {
    const n = Number(form.amount.replace(/,/g, ""));
    if (!isNaN(n)) return n;
  }
  // Compute from items if available
  if (form.items.length > 0) {
    return form.items.reduce((sum, it) => sum + it.qty * it.rate, 0);
  }
  return 0;
}

function computeLedgerImpact(
  type: EntryType,
  form: FormState,
  amount: number,
): { ledger: string; debit?: number; credit?: number }[] {
  const party = form.party || "(party)";
  const bank = form.bankLedger || "Bank";

  // Sales — Dr Debtor / Cr Sales + GST.
  // Tally default is GST-EXCLUSIVE: the line total (qty × rate) is the
  // TAXABLE value; GST is added ON TOP; the debtor is billed the grossed-up
  // total. (Inclusive-of-tax is a separate opt-in mode in Tally — see
  // RIKO_TALLY_VOUCHER_TYPES.md audit appendix.) Intra-state shown here as
  // CGST 9% + SGST 9%; place-of-supply would switch this to IGST 18%.
  if (type === "sales") {
    const taxable = amount;
    const cgst = Math.round(taxable * 0.09);
    const sgst = Math.round(taxable * 0.09);
    const total = taxable + cgst + sgst;
    return [
      { ledger: `${party} (Debtors)`, debit: total },
      { ledger: "Sales A/c", credit: taxable },
      { ledger: "Output CGST 9%", credit: cgst },
      { ledger: "Output SGST 9%", credit: sgst },
    ];
  }
  if (type === "purchase") {
    const taxable = amount;
    const cgst = Math.round(taxable * 0.09);
    const sgst = Math.round(taxable * 0.09);
    const total = taxable + cgst + sgst;
    return [
      { ledger: "Indirect Expenses", debit: taxable },
      { ledger: "Input CGST 9%", debit: cgst },
      { ledger: "Input SGST 9%", debit: sgst },
      { ledger: `${party} (Creditors)`, credit: total },
    ];
  }
  if (type === "receipt") {
    return [
      { ledger: bank, debit: amount },
      { ledger: `${party} (Debtors)`, credit: amount },
    ];
  }
  if (type === "payment") {
    return [
      { ledger: `${party} (Creditors)`, debit: amount },
      { ledger: bank, credit: amount },
    ];
  }
  if (type === "contra") {
    return [
      { ledger: form.toLedger || "(To bank)", debit: amount },
      { ledger: form.fromLedger || "(From bank)", credit: amount },
    ];
  }
  if (type === "journal") {
    return [
      { ledger: "Debit ledger", debit: amount },
      { ledger: "Credit ledger", credit: amount },
    ];
  }
  // Credit Note reverses a Sales — same GST-exclusive grossing as Sales.
  if (type === "credit-note") {
    const taxable = amount;
    const cgst = Math.round(taxable * 0.09);
    const sgst = Math.round(taxable * 0.09);
    const total = taxable + cgst + sgst;
    return [
      { ledger: "Sales A/c", debit: taxable },
      { ledger: "Output CGST 9%", debit: cgst },
      { ledger: "Output SGST 9%", debit: sgst },
      { ledger: `${party} (Debtors)`, credit: total },
    ];
  }
  // Debit Note reverses a Purchase.
  if (type === "debit-note") {
    const taxable = amount;
    const cgst = Math.round(taxable * 0.09);
    const sgst = Math.round(taxable * 0.09);
    const total = taxable + cgst + sgst;
    return [
      { ledger: `${party} (Creditors)`, debit: total },
      { ledger: "Indirect Expenses", credit: taxable },
      { ledger: "Input CGST 9%", credit: cgst },
      { ledger: "Input SGST 9%", credit: sgst },
    ];
  }
  // Inventory + Order + Memo vouchers — no accounting impact
  return [];
}
