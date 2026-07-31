"use client";

/* ═══════════════════════════════════════════════════════════════
   In-UI guidance for editing the agent registry.

   WHY IN THE UI AND NOT A DOC: an admin about to change the text that tells a CFO-facing
   model how to read a balance sheet needs the warning AT THAT MOMENT, not in a file they have
   not opened. Every rule below is a mistake that actually happened during development, or a
   coupling that is invisible from the edit box.

   Keep these honest and specific. A guide that says "be careful" teaches nothing; a guide
   that says "removing this line makes the model answer in Chinese" prevents an outage.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { BookOpen, ChevronDown, ChevronRight, AlertTriangle } from "lucide-react";

type Kind = "prompt" | "tool" | "pricing" | "config" | "recipe" | "report";

interface Guide {
  what: string;
  /** Things that WILL break something. Each is a real observed failure or a hard coupling. */
  danger: string[];
  /** Safe, useful edits — so the guide encourages use, not just fear. */
  safe: string[];
  /** How to know the edit worked. */
  verify: string;
}

const GUIDES: Record<Kind, Guide> = {
  prompt: {
    what:
      "The whole system prompt — the agent's persona, its tool-use rules, and the financial-correctness steering it applies to every question. This is the highest-blast-radius edit on this screen.",
    danger: [
      "Keep the {{today}}, {{fiscalLine}} and {{booksLine}} placeholders. They are substituted per run; delete one and the agent loses today's date or stops disclosing that the books are stale.",
      "Do not remove the '# Language — absolute' section. Both models in the chain are Chinese-origin and reliably answer in Chinese without it — measured, not theoretical.",
      "Do not remove the markdown-table rule. Without it the model puts blank lines between rows, and each row renders as its own mis-sized table.",
      "Do not remove the 'never put internal ids in your prose' rule, or answers start citing (c1) and (table t7) at the customer.",
      "Do not remove the not_computable paragraph. The model then treats an undefined metric as a failure and invents a number instead of explaining why it does not apply.",
    ],
    safe: [
      "Tightening tone, adding a worked example, or clarifying an existing rule.",
      "Adding steering for a question type the agent handles badly — this is the cheapest fix available.",
    ],
    verify:
      "Ask the affected question in chat on dev, then open Runs and read the trajectory. Compare against a run from before your edit.",
  },
  tool: {
    what:
      "The description the model reads for one tool — what it is for, when to reach for it, and the financial gotchas. This is the most useful thing to tune and the safest to experiment with.",
    danger: [
      "This is the DESCRIPTION only. Input schemas stay in code because they mirror deployed SQL signatures — that is why there is no field for them here.",
      "Do not delete the correctness rules embedded in a description. 'Revenue is get_nature(Sales Accounts), NEVER get_voucher(Sales)' exists because the latter is ~10x smaller and the model gets it wrong without being told.",
      "Leaving the box empty does not disable a tool — it falls back to the shipped text. Use the inactive toggle if you really mean to remove steering.",
      "Descriptions are prompt tokens on every single turn. A 500-word description costs money on every run and buries the important line.",
    ],
    safe: [
      "Adding a 'USE FOR' / 'DO NOT USE FOR' line when the model keeps picking the wrong tool.",
      "Naming a tenant-specific quirk the model keeps tripping over.",
    ],
    verify:
      "Ask a question that should route to this tool, then check in Runs that the trajectory actually calls it — and that it stopped calling the wrong one.",
  },
  pricing: {
    what:
      "USD per 1,000,000 tokens for one model, ap-south-1 on-demand. Feeds the per-run cost in the journal and the dev cost line.",
    danger: [
      "A wrong rate is SILENT. Nothing fails — the cost figures are simply wrong, and every historical comparison drifts with them.",
      "These are ap-south-1 rates, roughly 20% above US list. Copying a US price understates real spend.",
      "Editing pricing does not re-cost past runs. Journal rows keep the rate that applied when they ran, which is correct — do not expect old numbers to move.",
    ],
    safe: [
      "Updating a rate when AWS changes it, and setting verified_at to the date you checked.",
      "Adding a row for a model you are about to put in the registry chain.",
    ],
    verify: "Run one question, then check its cost in Runs against tokens × your new rate.",
  },
  config: {
    what:
      "Loop budgets and caps. Each carries its own min/max, enforced on save, plus a note on what it trades off.",
    danger: [
      "Raising max_iters is the LAST lever, not the first. A run that exhausts its budget is usually thrashing — more iterations buys a confidently wrong answer instead of a visibly broken one.",
      "wall_clock_ms should rise with max_iters, or extra iterations are unusable.",
      "history_turns = 0 disables follow-up context entirely: 'and in FY 21-22?' stops working.",
      "digest_max_rows trades reasoning quality against tokens on every turn. Lowering it hides rows from the model: attribution questions (\"what caused this?\") need enough of the ranked top rows to name the driver.",
      "kb_top_k raises tokens on every knowledge lookup; it is clamped to 1-20 regardless of what is saved.",
    ],
    safe: [
      "Small adjustments within the stated bounds while watching cost and failure rate in Runs.",
    ],
    verify: "Watch the failed/partial counts and average cost in Runs over the next few runs.",
  },
  recipe: {
    what:
      "A named metric the agent computes deterministically: which primitive calls supply each term, how each term reduces one result to a single number, and the arithmetic combining them. The model SELECTS a recipe; it never does the maths.",
    danger: [
      "Recipe bugs are SILENT. A wrong reduce returns a plausible number, not an error — nothing crashes and the figure guard passes it, because the value really did come from a tool.",
      "Saving an edit here takes the recipe OUT of the golden snapshot's protection. That test pins the 28 code recipes against synthetic books; no CI runs against a database row. Preview + Validate are your remaining checks — read them properly, and re-verify edited recipes (badged `edited`) after every release.",
      "Operand ORDER matters for subtract and divide. Swapping current_ratio's two terms yields 1.64 instead of 0.61 — both look like plausible ratios, and only the preview's before/after will tell you which one you just wrote.",
      "Sign conventions are not intuitive: Income and Sales close CREDIT (negative) and are negated to read positive. Getting this wrong flips a profit into a loss.",
      "Balance-sheet terms are point_in_time; P&L terms are period; opening stock is period_open. The wrong window silently measures the wrong span.",
      "If a denominator can legitimately be zero, declare notComputable. Otherwise the metric returns 0, which for a ratio reads as the WORST possible answer rather than 'no answer'.",
      "Don't change `name` on an existing recipe. The name is the key the model selects by and the registry stores under — a rename creates a SECOND recipe and leaves the original live. Use Clone, then deactivate the old one.",
    ],
    safe: [
      "Editing a label, description or family — none of these touch the arithmetic.",
      "Cloning an existing recipe into a variant, then confirming it against a figure you can verify in Tally.",
      "Reverting: an edited recipe can always be put back to the shipped code version, and the change stays in the audit log.",
    ],
    verify:
      "Two steps, and the second is the one that actually establishes correctness. (1) In the preview, read the TERM values, not just the result — a term that comes back 0 usually means the extract kind or the group name doesn't match that company's chart of accounts, and the metric will then read as a confident wrong number. (2) Run \u201cValidate all\u201d for a real company you can open in Tally, and compare the figures. That pass also runs the company-independent invariants (quick \u2264 current, working capital = CA \u2212 CL, net profit = income \u2212 expenses, \u2026) which catch inverted operands and sign flips without you needing to know the right answer. Every validation is recorded per recipe, so a recipe badged \u201cnever validated\u201d has genuinely never been checked against real books in THIS environment \u2014 company ids differ between dev and prod, so a dev check does not carry over.",
  },
  report: {
    what:
      "A report SPEC decides the shape of a statement: which primitive it reads, which columns the model may choose from, and how the opening / totals / closing rows are built. It decides no value — the figures come from the primitive and are assembled by code, which is why choosing a column can never change a total.",
    danger: [
      "Only currency columns may be summed. Totalling a running balance, a date or a day-count produces a real-looking number that means nothing — the validator refuses it, and that refusal is load-bearing rather than fussy.",
      "`offerable` is what the MODEL may pick from. Widening it changes what the agent can show every customer without any further review; narrowing it can make a legitimate question unanswerable ('which bills are overdue' needs due_date and days_overdue).",
      "A column that is not in reports/columns.ts does not exist, however plausible the name. It would render as an empty column, which reads as the books having nothing to say rather than as a spec error.",
      "Totals are computed from the rows SHOWN, not from the primitive's own closing figure. That is deliberate: a filtered statement has to total what it displays. Do not 'fix' it to read the server's closing.",
      "Don't rename an existing report. The name is the key the model selects by and the registry stores under — a rename leaves the original live and creates a second report. Clone instead.",
      "The default columns are the conventional five-column statement a CA expects (Date, Voucher, Vch #, Debit, Credit). Changing the default changes every report nobody asked a specific question about.",
    ],
    safe: [
      "Adding a field to `offerable` that the catalogue already declares — this is how you let the agent answer a new kind of question with an existing report.",
      "Editing the label, description, section name or footnote; the description is what tells the model when to build this report and which columns suit which question.",
      "Cloning a report into a variant with different defaults, then building it against a company you can check in Tally.",
    ],
    verify:
      "Use the column pickers and Build & preview: the document shown is exactly what a customer receives, so read the actual rows. Two things to check specifically — (1) the summary band must be IDENTICAL whichever columns you tick; if it moves, the spec is wrong, and (2) tick a column you rarely use and confirm it is populated rather than empty, which is how a mis-named field shows up. Then reconcile the four summary figures against the same statement in Tally.",
  },
};

export function AgentGuide({ kind }: { kind: Kind }) {
  const [open, setOpen] = useState(false);
  const g = GUIDES[kind];
  if (!g) return null;

  return (
    <div className="rounded-lg" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-2 px-3 py-2 text-left">
        {open ? <ChevronDown size={13} style={{ color: "var(--text-4)" }} /> : <ChevronRight size={13} style={{ color: "var(--text-4)" }} />}
        <BookOpen size={13} style={{ color: "var(--text-3)" }} />
        <span className="text-[12px] font-medium" style={{ color: "var(--text-2)" }}>
          How to edit this safely
        </span>
        {!open && (
          <span className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
            — {g.danger.length} thing{g.danger.length === 1 ? "" : "s"} that can break the agent
          </span>
        )}
      </button>

      {open && (
        <div className="px-3 pb-3 space-y-2.5">
          <p className="text-[12px]" style={{ color: "var(--text-2)" }}>{g.what}</p>

          {g.danger.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 mb-1">
                <AlertTriangle size={12} style={{ color: "var(--red)" }} />
                <span className="text-[11.5px] font-semibold" style={{ color: "var(--text-2)" }}>Will break things</span>
              </div>
              <ul className="space-y-1 pl-4 list-disc">
                {g.danger.map((d, i) => (
                  <li key={i} className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>{d}</li>
                ))}
              </ul>
            </div>
          )}

          {g.safe.length > 0 && (
            <div>
              <span className="text-[11.5px] font-semibold" style={{ color: "var(--text-2)" }}>Safe and useful</span>
              <ul className="space-y-1 pl-4 list-disc mt-1">
                {g.safe.map((d, i) => (
                  <li key={i} className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>{d}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
            <strong style={{ color: "var(--text-3)" }}>Check your change:</strong> {g.verify}
          </p>

          <p className="text-[11px] pt-1" style={{ color: "var(--text-4)", borderTop: "1px solid var(--border)" }}>
            Every save is versioned and audited, and the previous value is kept — use “history” on
            an item to see what it said before. Changes affect NEW runs only; in-flight runs keep
            the values they started with.
          </p>
        </div>
      )}
    </div>
  );
}
