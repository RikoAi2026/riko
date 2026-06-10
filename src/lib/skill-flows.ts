/* ═══════════════════════════════════════════════════════════════
   skill-flows — hand-authored process maps for the GST + TDS skills.

   The playbook's "Core workflow" is a linear step list. GST returns
   branch: gateways with multiple outcomes, maker-checker stops, and
   loops (GSTR-1A). This file models those as a "spine + offshoots"
   flow that a hand-rolled renderer (process-map.tsx) lays out
   vertically — no graph-layout engine, mobile-first.

   The happy path is the ordered node list (the spine). A gateway
   carries `pass` (the label on the edge that continues down the
   spine) and `branches` (the off-paths). A branch ends in a terminal
   node (stop/event) or a `rejoinsAt` annotation naming where it
   re-enters the spine. Branch nodes may themselves be gateways
   (the renderer recurses).

   Transcribed from riko-gst-workflows.html (the Mermaid source).
   Honesty: maker-checker ("You approve") + external ("You file on
   the portal") + stop nodes reinforce read-only / maker != checker.
   ═══════════════════════════════════════════════════════════════ */

export type FlowKind = "event" | "riko" | "gate" | "human" | "external" | "stop";

export interface FlowBranch {
  /** The outcome / edge label off a gateway. */
  label: string;
  /** The off-path nodes (may include nested gateways). */
  nodes?: FlowNode[];
  /** Display label of the spine node this path re-enters, if it merges back. */
  rejoinsAt?: string;
}

export interface FlowNode {
  id: string;
  kind: FlowKind;
  label: string;
  sub?: string;
  /** For gateways: the label on the edge that continues down the spine. */
  pass?: string;
  /** For gateways: the off-path outcomes. */
  branches?: FlowBranch[];
}

const GSTR_1_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "Start" },
  {
    id: "P1",
    kind: "riko",
    label: "Pull outward vouchers from Tally",
    sub: "sales · credit / debit notes · exports · advances",
  },
  {
    id: "P2",
    kind: "riko",
    label: "Classify the supplies",
    sub: "B2B · B2C-large · B2C-small · exports · nil-rated",
  },
  {
    id: "G1",
    kind: "gate",
    label: "Valid & active GSTIN on every B2B line?",
    pass: "All valid",
    branches: [
      {
        label: "Invalid / inactive",
        nodes: [{ id: "H1", kind: "stop", label: "Hold line · flag for correction" }],
        rejoinsAt: "Build HSN summary",
      },
    ],
  },
  {
    id: "G2",
    kind: "gate",
    label: "Above e-invoice threshold & every B2B invoice has an IRN?",
    pass: "IRN present / NA",
    branches: [
      {
        label: "Missing IRN",
        nodes: [
          {
            id: "H2",
            kind: "stop",
            label: "Fetch / generate IRN first",
            sub: "no IRN means an invalid B2B invoice",
          },
        ],
        rejoinsAt: "Build HSN summary",
      },
    ],
  },
  { id: "P3", kind: "riko", label: "Build HSN summary", sub: "4 or 6-digit per turnover band" },
  { id: "P4", kind: "riko", label: "Cross-check vs e-invoice & e-way-bill data" },
  {
    id: "G3",
    kind: "gate",
    label: "Missing or mismatched invoices vs books?",
    pass: "Clean",
    branches: [
      {
        label: "Discrepancy",
        nodes: [{ id: "R1", kind: "human", label: "You review the flagged items" }],
        rejoinsAt: "Render GSTR-1 JSON",
      },
    ],
  },
  { id: "D1", kind: "riko", label: "Render GSTR-1 JSON + filing summary" },
  { id: "A1", kind: "human", label: "You approve" },
  { id: "F1", kind: "external", label: "You file GSTR-1 on the portal", sub: "by the 11th" },
  { id: "E", kind: "event", label: "Filed" },
];

const GSTR_2B_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "GSTR-2B generated", sub: "the 14th" },
  { id: "P1", kind: "external", label: "Pull the static GSTR-2B via INFINI" },
  { id: "P2", kind: "riko", label: "Pull book ITC / purchase register from Tally" },
  {
    id: "P3",
    kind: "riko",
    label: "Match: GSTIN + invoice no. exact",
    sub: "then fuzzy on date + amount · ₹100 tolerance",
  },
  {
    id: "G1",
    kind: "gate",
    label: "Match outcome?",
    pass: "Matched",
    branches: [
      {
        label: "In 2B, not in books",
        nodes: [
          { id: "V1", kind: "riko", label: "Draft the missing purchase voucher" },
          { id: "WB", kind: "human", label: "You approve write-back to Tally" },
        ],
        rejoinsAt: "Confirm eligible ITC",
      },
      {
        label: "In books, not in 2B",
        nodes: [
          {
            id: "D1",
            kind: "stop",
            label: "Supplier hasn't filed · park it",
            sub: "not claimable this period",
          },
        ],
        rejoinsAt: "the materiality check below",
      },
      {
        label: "Value mismatch over tolerance",
        nodes: [
          { id: "FL", kind: "riko", label: "Flag the discrepancy" },
          {
            id: "G3",
            kind: "gate",
            label: "Discrepancy over the materiality threshold?",
            branches: [
              {
                label: "Yes",
                nodes: [
                  {
                    id: "MH",
                    kind: "human",
                    label: "You dispose: receipt · refund · defer · chase",
                  },
                ],
                rejoinsAt: "Confirm eligible ITC",
              },
              { label: "No", rejoinsAt: "Confirm eligible ITC" },
            ],
          },
        ],
      },
    ],
  },
  { id: "C1", kind: "riko", label: "Stage the eligible ITC" },
  {
    id: "G2",
    kind: "gate",
    label: "Blocked credit u/s 17(5) or RCM self-invoice?",
    pass: "No",
    branches: [
      {
        label: "Yes",
        nodes: [{ id: "X1", kind: "stop", label: "Exclude · route RCM to Table 3.1(d)" }],
        rejoinsAt: "Confirm eligible ITC",
      },
    ],
  },
  { id: "OK", kind: "riko", label: "Confirm eligible ITC" },
  { id: "R1", kind: "riko", label: "Render the 2B Match Report + eligible-ITC figure" },
  { id: "A1", kind: "human", label: "You review" },
  { id: "E", kind: "event", label: "Ready for 3B" },
];

const GSTR_3B_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "GSTR-1 & 2B done" },
  {
    id: "P1",
    kind: "external",
    label: "Pull locked outward liability from filed GSTR-1 / 1A",
    sub: "Tables 3.1 and 3.2 · non-editable",
  },
  {
    id: "G1",
    kind: "gate",
    label: "Liability ties to books?",
    pass: "Ties",
    branches: [
      {
        label: "Mismatch",
        nodes: [
          {
            id: "G2",
            kind: "gate",
            label: "GSTR-1A window still open?",
            branches: [
              {
                label: "Open",
                nodes: [
                  {
                    id: "L1",
                    kind: "stop",
                    label: "Route to the GSTR-1A loop",
                    sub: "cannot be fixed inside 3B",
                  },
                  { id: "E2", kind: "event", label: "Back to GSTR-1A" },
                ],
              },
              {
                label: "Closed",
                nodes: [{ id: "L2", kind: "stop", label: "Carry forward / DRC-03 + interest" }],
              },
            ],
          },
        ],
      },
    ],
  },
  { id: "P2", kind: "riko", label: "Compute eligible ITC from the 2B recon · Table 4" },
  {
    id: "P3",
    kind: "riko",
    label: "Manual entry · Table 3.1(d) RCM",
    sub: "imports + unregistered RCM, not auto-filled",
  },
  {
    id: "G3",
    kind: "gate",
    label: "RCM ITC in 4A but Table 3.1(d) empty?",
    pass: "Consistent",
    branches: [
      {
        label: "Yes · negative RCM balance",
        nodes: [
          {
            id: "H1",
            kind: "stop",
            label: "Portal blocks filing · pay the 3.1(d) RCM in cash first",
          },
        ],
        rejoinsAt: "Net cash payable",
      },
    ],
  },
  {
    id: "P4",
    kind: "riko",
    label: "Net cash payable = output − eligible ITC",
    sub: "check cash & credit ledgers",
  },
  { id: "P5", kind: "riko", label: "Add interest / late fee if applicable" },
  { id: "P6", kind: "riko", label: "Render 3B draft + recon: 1 vs 3B vs 2B" },
  { id: "A1", kind: "human", label: "You approve the final numbers" },
  { id: "F1", kind: "external", label: "You file 3B and pay on the portal", sub: "by the 20th" },
  { id: "E", kind: "event", label: "Filed" },
];

/* TDS — the whole deduct -> deposit -> return -> reconcile cycle (the doc's
   overview diagram). The monthly loop folds the quarterly return in at
   quarter-end; the human gates (approve deduction, pay challan, file return)
   reinforce read-only / maker != checker. */
const QUICK_TDS_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "Expense / payment / credit booked" },
  { id: "A", kind: "riko", label: "Deduct at source", sub: "pick section · rate · check PAN" },
  { id: "AP", kind: "human", label: "You approve", sub: "net payment + TDS post to Tally" },
  { id: "B", kind: "riko", label: "Aggregate the month's TDS by section" },
  { id: "BP", kind: "external", label: "You pay the challan", sub: "by the 7th · 30 Apr for March" },
  {
    id: "Q1",
    kind: "gate",
    label: "Quarter ended?",
    pass: "Yes",
    branches: [{ label: "No · next month", rejoinsAt: "Deduct at source (next month's payments)" }],
  },
  { id: "C", kind: "riko", label: "Draft the quarterly return", sub: "24Q / 26Q / 27Q" },
  { id: "CP", kind: "external", label: "You file the return", sub: "by the 31st · e-filing / TRACES" },
  { id: "D", kind: "riko", label: "Generate Form 16 / 16A from TRACES" },
  { id: "E", kind: "riko", label: "Reconcile 26AS / AIS · clear TRACES defaults" },
  { id: "G", kind: "event", label: "Period compliant" },
];

/* TDS certificates — Form 16A issuance, after TRACES processes the filed return. */
const FORM_16A_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "Quarter return filed" },
  {
    id: "G1",
    kind: "gate",
    label: "Return processed on TRACES yet?",
    pass: "Processed",
    branches: [
      {
        label: "Not yet",
        nodes: [
          {
            id: "W1",
            kind: "stop",
            label: "Wait for TRACES processing",
            sub: "certificates can't generate before this",
          },
        ],
      },
    ],
  },
  { id: "P1", kind: "riko", label: "Pull the processed return + deductees from TRACES" },
  { id: "P2", kind: "riko", label: "Compile per-deductee Form 16A", sub: "non-salary · 26Q / 27Q" },
  {
    id: "G2",
    kind: "gate",
    label: "Valid PAN for every deductee?",
    pass: "All valid",
    branches: [
      {
        label: "Invalid / missing",
        nodes: [
          {
            id: "H1",
            kind: "stop",
            label: "Fix the PAN in the return first",
            sub: "else a broken 16A + 206AA short-deduction",
          },
        ],
        rejoinsAt: "Render certificates + ZIP",
      },
    ],
  },
  { id: "P3", kind: "riko", label: "Render certificates + ZIP" },
  { id: "A1", kind: "human", label: "You review the batch" },
  {
    id: "F1",
    kind: "external",
    label: "You dispatch to deductees",
    sub: "within ~15 days of the return due date",
  },
  { id: "E", kind: "event", label: "Certificates issued" },
];

/* TDS working paper — the section / challan tie-out that feeds the quarterly return. */
const TDS_WORKING_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "Period close · before the return" },
  { id: "P1", kind: "riko", label: "Pull the period's TDS deductions from Tally" },
  { id: "P2", kind: "riko", label: "Group by section + deductee" },
  {
    id: "P3",
    kind: "riko",
    label: "Tie deducted against deposited",
    sub: "challan / CIN, per section + month",
  },
  {
    id: "G1",
    kind: "gate",
    label: "Deducted ties to deposited?",
    pass: "Ties",
    branches: [
      {
        label: "Gap",
        nodes: [
          {
            id: "H1",
            kind: "stop",
            label: "Flag late-deposit interest (1.5%/mo)",
            sub: "deducted-to-deposited · 201(1A)",
          },
        ],
        rejoinsAt: "Render the section-wise working",
      },
    ],
  },
  {
    id: "G2",
    kind: "gate",
    label: "Valid PAN for every deductee?",
    pass: "All valid",
    branches: [
      {
        label: "Invalid / missing",
        nodes: [
          {
            id: "H2",
            kind: "stop",
            label: "Flag for correction",
            sub: "else a 206AA 20% short-deduction",
          },
        ],
        rejoinsAt: "Render the section-wise working",
      },
    ],
  },
  { id: "P4", kind: "riko", label: "Render the section-wise working" },
  { id: "A1", kind: "human", label: "You review · this feeds the return" },
  { id: "E", kind: "event", label: "Ready for the return" },
];

/* Post to Tally — the write-back last mile. Honest about read-only-today:
   Riko prepares + stages; the live XML-gateway post is roadmap (the "today"
   branch is a labelled preview / manual import). Masters-before-vouchers,
   REMOTEID idempotency, and the duplicate / LINEERROR responses are the real
   Tally-import mechanics. */
const POST_TO_TALLY_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "Approved voucher(s) ready" },
  { id: "P1", kind: "riko", label: "Collect the approved vouchers" },
  {
    id: "G1",
    kind: "gate",
    label: "Required masters exist?",
    sub: "ledgers / parties / voucher type",
    pass: "All exist",
    branches: [
      {
        label: "Missing",
        nodes: [
          {
            id: "H1",
            kind: "stop",
            label: "Create / flag the missing master first",
            sub: "masters before vouchers",
          },
        ],
        rejoinsAt: "Build the Tally import payload",
      },
    ],
  },
  { id: "P2", kind: "riko", label: "Build the Tally import payload (XML)" },
  {
    id: "P3",
    kind: "riko",
    label: "Stamp a unique ID per voucher",
    sub: "REMOTEID / GUID — idempotency",
  },
  {
    id: "G2",
    kind: "gate",
    label: "Pre-flight green?",
    sub: "company open · Dr = Cr · date · GST",
    pass: "Green",
    branches: [
      {
        label: "Fails",
        nodes: [{ id: "H2", kind: "stop", label: "Fix the voucher first" }],
        rejoinsAt: "You approve the write-back",
      },
    ],
  },
  {
    id: "A1",
    kind: "human",
    label: "You approve the write-back",
    sub: "approver ≠ the drafter (maker-checker)",
  },
  {
    id: "G3",
    kind: "gate",
    label: "Write-back connector live?",
    pass: "Live · roadmap",
    branches: [
      {
        label: "Today · read-only",
        nodes: [
          {
            id: "X1",
            kind: "external",
            label: "Labelled preview — you import the payload",
            sub: "Tally · Import Data",
          },
        ],
        rejoinsAt: "Audit-log the action",
      },
    ],
  },
  {
    id: "P4",
    kind: "external",
    label: "Post via the Tally gateway",
    sub: "HTTP / XML · port 9000 · into the open company",
  },
  {
    id: "G4",
    kind: "gate",
    label: "Tally response?",
    pass: "Created",
    branches: [
      {
        label: "Duplicate (ID exists)",
        nodes: [{ id: "D1", kind: "stop", label: "Skip — already posted (idempotent)" }],
        rejoinsAt: "Audit-log the action",
      },
      {
        label: "Line error (LINEERROR)",
        nodes: [{ id: "H3", kind: "human", label: "You resolve the line error" }],
        rejoinsAt: "Post via the Tally gateway",
      },
    ],
  },
  { id: "P5", kind: "riko", label: "Capture the Tally voucher number + reconcile to source" },
  {
    id: "P6",
    kind: "riko",
    label: "Audit-log the action",
    sub: "who approved · when · source · voucher",
  },
  { id: "E", kind: "event", label: "Posted (or staged) · audit-logged" },
];

/* ── Build slice 1 — five validated skills (NEW_SKILLS_VALIDATION.md) ── */

const MONTH_END_CLOSE_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "Close kicks off", sub: "period ended · T+N clock starts" },
  {
    id: "P1",
    kind: "riko",
    label: "Pull close status",
    sub: "banks · sub-ledgers · registers · recurring JEs",
  },
  {
    id: "P2",
    kind: "riko",
    label: "Build the close calendar",
    sub: "backwards from TDS 7th · GSTR-1 11th · PF/ESI 15th · 3B 20th",
  },
  {
    id: "G1",
    kind: "gate",
    label: "All reconciliations tied?",
    sub: "bank recs zero/explained · AR/AP control = sub-ledger",
    pass: "All green",
    branches: [
      {
        label: "Open item",
        nodes: [
          { id: "H1", kind: "human", label: "Assign an owner + date", sub: "exception tracked on the board" },
        ],
        rejoinsAt: "Check recurring JEs",
      },
    ],
  },
  {
    id: "P3",
    kind: "riko",
    label: "Check recurring JEs",
    sub: "depreciation · prepaids · provisions — drafts routed for approval",
  },
  {
    id: "G2",
    kind: "gate",
    label: "GST registers = books?",
    pass: "Tied",
    branches: [
      {
        label: "Gap found",
        nodes: [
          {
            id: "H2",
            kind: "stop",
            label: "Hold the close on this area",
            sub: "fix the tie-out — never file off untied registers",
          },
        ],
        rejoinsAt: "Area sign-offs",
      },
    ],
  },
  {
    id: "H3",
    kind: "human",
    label: "Area sign-offs",
    sub: "maker ≠ checker — preparer can't sign their own area",
  },
  {
    id: "E1",
    kind: "external",
    label: "You lock the period in Tally",
    sub: "post-lock fixes go through a fresh JE, never an edit",
  },
  { id: "P4", kind: "riko", label: "Render the close pack", sub: "calendar · status · exceptions · sign-offs" },
  { id: "End", kind: "event", label: "Closed · MIS out" },
];

const CA_REVIEW_SIGNOFF_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "Pack ready for review", sub: "GSTR-3B / TDS / MIS — any Riko deliverable" },
  {
    id: "P1",
    kind: "riko",
    label: "Load the pack + its assumptions",
    sub: "what the preparer claimed, stated up front",
  },
  {
    id: "G1",
    kind: "gate",
    label: "Every key figure traces to source?",
    pass: "All trace",
    branches: [
      {
        label: "Break found",
        nodes: [
          { id: "H1", kind: "human", label: "Query to the preparer", sub: "evidence requested · logged" },
        ],
        rejoinsAt: "Draft observations",
      },
    ],
  },
  { id: "P2", kind: "riko", label: "Draft observations", sub: "facts layer only — opinion stays with the CA" },
  {
    id: "G2",
    kind: "gate",
    label: "Observations resolved?",
    pass: "Resolved / explained",
    branches: [
      {
        label: "Unresolved",
        nodes: [
          { id: "P3", kind: "riko", label: "Carry as qualification", sub: "into the note — no silent drops" },
        ],
        rejoinsAt: "CA signs the note",
      },
    ],
  },
  {
    id: "H2",
    kind: "human",
    label: "CA signs the note",
    sub: "maker ≠ checker — the pack's preparer can't be its reviewer",
  },
  {
    id: "E1",
    kind: "external",
    label: "CA generates the UDIN on udin.icai.org",
    sub: "18 digits · at signing or within 60 days · Riko never creates one",
  },
  { id: "P4", kind: "riko", label: "Log sign-off + UDIN", sub: "the firm's sign-off register" },
  { id: "End", kind: "event", label: "Signed + logged" },
];

const CUSTOMER_STATEMENT_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "Party asks for their statement" },
  {
    id: "P1",
    kind: "riko",
    label: "Pull the party ledger",
    sub: "opening balance · invoices · receipts · CN/DN with voucher numbers",
  },
  { id: "P2", kind: "riko", label: "Tie + compute the running balance", sub: "opening + Dr − Cr = closing" },
  {
    id: "G1",
    kind: "gate",
    label: "Closing = the Outstanding screen figure?",
    pass: "Matches",
    branches: [
      {
        label: "Mismatch",
        nodes: [
          {
            id: "H1",
            kind: "stop",
            label: "Don't send a wrong statement",
            sub: "reconcile first (Bank Recon / ledger fix), then re-run",
          },
        ],
      },
    ],
  },
  { id: "P3", kind: "riko", label: "Render the PDF", sub: "voucher-level detail + the ageing strip" },
  {
    id: "H2",
    kind: "human",
    label: "You review + send",
    sub: "covering message is template-bound (WhatsApp/SMS rules)",
  },
  { id: "End", kind: "event", label: "Sent + logged", sub: "template ID on the audit trail" },
];

const CASH_RUNWAY_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "Founder asks a what-if", sub: "'can I afford…?'" },
  { id: "P1", kind: "riko", label: "Pull cash + trailing burn", sub: "all banks · 3-month average net burn" },
  { id: "P2", kind: "riko", label: "Compute the base case", sub: "runway = cash ÷ avg net burn · directional" },
  {
    id: "P3",
    kind: "riko",
    label: "Model each lever",
    sub: "stated deltas + lags · hires at full CTC load",
  },
  {
    id: "G1",
    kind: "gate",
    label: "Combine levers?",
    pass: "Single levers",
    branches: [
      {
        label: "Combine",
        nodes: [
          { id: "P4", kind: "riko", label: "Compute the combined case", sub: "labelled separately — never silently stacked" },
        ],
        rejoinsAt: "Rank + recommend",
      },
    ],
  },
  { id: "P5", kind: "riko", label: "Rank + recommend", sub: "runway delta vs base · inputs shown per scenario" },
  { id: "H1", kind: "human", label: "Founder picks the move", sub: "Riko computes · you decide" },
  { id: "End", kind: "event", label: "Decision logged" },
];

const CMA_DATA_FLOW: FlowNode[] = [
  { id: "S", kind: "event", label: "Renewal / enhancement ask", sub: "bank requests CMA data" },
  {
    id: "P1",
    kind: "riko",
    label: "Pull the financials",
    sub: "2 yrs actuals · current estimate · projection inputs",
  },
  { id: "P2", kind: "riko", label: "Form II · operating statement", sub: "actuals → estimate → projections" },
  {
    id: "P3",
    kind: "riko",
    label: "Forms III + IV · balance sheet + CA/CL",
    sub: "holding levels: debtor · stock · creditor days",
  },
  {
    id: "G1",
    kind: "gate",
    label: "Projections tie to actuals?",
    pass: "Consistent",
    branches: [
      {
        label: "Break",
        nodes: [
          {
            id: "H1",
            kind: "human",
            label: "Justify or revise",
            sub: "a banker reads the breaks first — state the reason on the sheet",
          },
        ],
        rejoinsAt: "Form V · MPBF",
      },
    ],
  },
  {
    id: "P4",
    kind: "riko",
    label: "Form V · MPBF",
    sub: "Tandon method II · margin = 25% of total current assets",
  },
  {
    id: "G2",
    kind: "gate",
    label: "MPBF ≥ the ask?",
    pass: "Supports it",
    branches: [
      {
        label: "Falls short",
        nodes: [
          {
            id: "H2",
            kind: "human",
            label: "Trim the ask or justify the build-up",
            sub: "the bank will cut to what MPBF supports",
          },
        ],
        rejoinsAt: "Form VI + render",
      },
    ],
  },
  { id: "P5", kind: "riko", label: "Form VI + render", sub: "fund flow · the six-statement workbook" },
  {
    id: "E1",
    kind: "external",
    label: "You submit to the bank",
    sub: "indicative — their format + sanction terms govern",
  },
  { id: "End", kind: "event", label: "Submitted" },
];

export const SKILL_FLOWS: Record<string, FlowNode[]> = {
  "gstr-1-outward-prep": GSTR_1_FLOW,
  "gstr-2b-recon": GSTR_2B_FLOW,
  "gstr-3b-summary-prep": GSTR_3B_FLOW,
  "quick-tds-return": QUICK_TDS_FLOW,
  "batch-form-16a": FORM_16A_FLOW,
  "tds-working": TDS_WORKING_FLOW,
  "post-to-tally": POST_TO_TALLY_FLOW,
  "month-end-close": MONTH_END_CLOSE_FLOW,
  "ca-review-signoff": CA_REVIEW_SIGNOFF_FLOW,
  "customer-statement": CUSTOMER_STATEMENT_FLOW,
  "cash-runway-scenarios": CASH_RUNWAY_FLOW,
  "cma-data-prep": CMA_DATA_FLOW,
};

/** The process map for a skill slug, or undefined if it has none (falls back to the linear step list). */
export function getSkillFlow(slug: string): FlowNode[] | undefined {
  return SKILL_FLOWS[slug];
}
