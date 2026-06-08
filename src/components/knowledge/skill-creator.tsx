"use client";

/* ═══════════════════════════════════════════════════════════════
   SkillCreator — "New skill" guided scaffold.

   Ramp's skill-creator is a meta-skill: the agent helps you author a
   new SOP. Here, a 3-field guided flow (name → practice → describe)
   scaffolds the 9-section blueprint as a Firm-custom draft. The CA
   refines the sections afterwards in SkillDetail.

   Mockup-only: the draft lives in the Knowledge screen's local state.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Sparkles, ArrowRight, ArrowLeft, Wand2 } from "lucide-react";
import { PRACTICE_LABELS, PRACTICE_COLORS, type Practice } from "@/lib/procedures";
import { type ResolvedSkill } from "@/lib/skills";

const PRACTICE_OPTIONS: Practice[] = ["cas", "fpa", "banking", "compliance", "audit", "tax", "other"];

function slugify(s: string): string {
  return s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "untitled";
}

function toast(msg: string) {
  try {
    window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));
  } catch {
    /* ignore */
  }
}

interface SkillCreatorProps {
  open: boolean;
  onClose: () => void;
  onCreate: (skill: ResolvedSkill) => void;
}

export function SkillCreator({ open, onClose, onCreate }: SkillCreatorProps) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [practice, setPractice] = useState<Practice>("cas");
  const [desc, setDesc] = useState("");

  const reset = () => { setStep(0); setName(""); setPractice("cas"); setDesc(""); };
  const close = () => { reset(); onClose(); };

  const canNext = step === 0 ? name.trim().length > 1 : step === 1 ? true : desc.trim().length > 4;

  const create = () => {
    const draft: ResolvedSkill = {
      slug: `draft-${slugify(name)}`,
      name: name.trim(),
      practice,
      tags: ["Draft", PRACTICE_LABELS[practice]],
      description: desc.trim(),
      use_when: ["Riko will sharpen this trigger scope once you run the skill the first time."],
      do_not_use_when: ["Filing or posting to a government portal — Riko drafts; it does not file today."],
      composes_with: [],
      questions: [
        { label: "Company", value: "Bandra Soap Pvt Ltd", required: true },
        { label: "Period", value: "You confirm", required: true },
      ],
      workflow: [
        { title: "Pull the source data Riko needs from Tally", kind: "tally_pull" },
        { title: "Compute the figures your description implies", kind: "compute" },
        { title: "Draft the deliverable", kind: "compose" },
        { title: "Render for review", kind: "render" },
      ],
      key_rules: [
        "Every figure ties back to its Tally source — the working is shown.",
        "Output is a labelled preview. Nothing posts to Tally without your one-click confirm.",
      ],
      not_supported: ["Posting or filing to external systems (Riko is read-only on Tally today)."],
      examples: [
        { user: `run ${name.trim().toLowerCase()}`, riko: "Confirms the inputs, runs the draft workflow, and hands back a deliverable to review." },
      ],
      done_when: ["A draft deliverable is ready for your review."],
      known_issues: ["Freshly drafted — refine the sections below, then run it to let Riko learn your conventions."],
      client_notes: [],
      source: "firm-custom",
      edited_by: "You",
      edited_at: "just now",
      authored: true,
    };
    onCreate(draft);
    toast("Skill drafted · saved to this demo");
    close();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.45)" }}
          onClick={close}
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            className="w-full max-w-[480px] rounded-xl overflow-hidden"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 pt-4 pb-3" style={{ borderBottom: "1px solid var(--border)" }}>
              <div className="flex items-center gap-2">
                <Wand2 size={16} style={{ color: "var(--gold, #D4A853)" }} />
                <h2 className="text-[15px] font-bold" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>New skill</h2>
              </div>
              <button onClick={close} className="p-1 rounded-md cursor-pointer" style={{ color: "var(--text-3)" }} aria-label="Close"><X size={16} /></button>
            </div>

            {/* Progress */}
            <div className="px-5 pt-3">
              <div className="flex items-center gap-1.5">
                {[0, 1, 2].map((i) => (
                  <span key={i} className="h-1 rounded-full flex-1 transition-colors" style={{ background: i <= step ? "var(--gold, #D4A853)" : "var(--border)" }} />
                ))}
              </div>
              <p className="text-[10px] mt-1.5" style={{ color: "var(--text-4)" }}>Step {step + 1} of 3 · Riko scaffolds the 9 sections; you refine them.</p>
            </div>

            {/* Body */}
            <div className="px-5 py-4 min-h-[148px]">
              {step === 0 && (
                <div>
                  <label className="text-[12px] font-semibold block mb-1.5" style={{ color: "var(--text-1)" }}>What should this skill be called?</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && canNext) setStep(1); }}
                    autoFocus
                    placeholder="e.g. Monthly Vendor Statement Recon"
                    className="w-full text-[13px] rounded-md px-3 py-2 outline-none"
                    style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-1)" }}
                  />
                  <p className="text-[11px] mt-2 leading-relaxed" style={{ color: "var(--text-3)" }}>Name it the way you&apos;d ask for it in chat. Riko will use it as the trigger.</p>
                </div>
              )}
              {step === 1 && (
                <div>
                  <label className="text-[12px] font-semibold block mb-2" style={{ color: "var(--text-1)" }}>Which practice does it belong to?</label>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {PRACTICE_OPTIONS.map((p) => (
                      <button
                        key={p}
                        onClick={() => setPractice(p)}
                        className="text-[11.5px] font-semibold px-2.5 py-1 rounded-full cursor-pointer"
                        style={{
                          background: practice === p ? `color-mix(in srgb, ${PRACTICE_COLORS[p]} 14%, transparent)` : "var(--bg-primary)",
                          color: practice === p ? PRACTICE_COLORS[p] : "var(--text-2)",
                          border: `1px solid ${practice === p ? `color-mix(in srgb, ${PRACTICE_COLORS[p]} 40%, transparent)` : "var(--border)"}`,
                        }}
                      >
                        {PRACTICE_LABELS[p]}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] mt-3 leading-relaxed" style={{ color: "var(--text-3)" }}>This sets the colour and groups the skill in your library.</p>
                </div>
              )}
              {step === 2 && (
                <div>
                  <label className="text-[12px] font-semibold block mb-1.5" style={{ color: "var(--text-1)" }}>Describe what it should do</label>
                  <textarea
                    value={desc}
                    onChange={(e) => setDesc(e.target.value)}
                    autoFocus
                    rows={4}
                    placeholder="e.g. Pull each vendor's statement, match it line-by-line against our purchase ledger, and flag the gaps for review."
                    className="w-full text-[12.5px] leading-relaxed rounded-md px-3 py-2 outline-none resize-y"
                    style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-1)" }}
                  />
                  <p className="text-[11px] mt-2 leading-relaxed" style={{ color: "var(--text-3)" }}>Plain English. Riko drafts the workflow, key rules, and examples from this — you edit them after.</p>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-2 px-5 py-3" style={{ borderTop: "1px solid var(--border)" }}>
              {step > 0 ? (
                <button onClick={() => setStep((s) => s - 1)} className="flex items-center gap-1 text-[12px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer" style={{ color: "var(--text-3)" }}>
                  <ArrowLeft size={13} /> Back
                </button>
              ) : <span />}
              {step < 2 ? (
                <button onClick={() => canNext && setStep((s) => s + 1)} disabled={!canNext} className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer" style={{ background: canNext ? "var(--text-1)" : "var(--bg-hover)", color: canNext ? "var(--bg-surface)" : "var(--text-4)" }}>
                  Next <ArrowRight size={13} />
                </button>
              ) : (
                <button onClick={() => canNext && create()} disabled={!canNext} className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer" style={{ background: canNext ? "var(--green)" : "var(--bg-hover)", color: canNext ? "#fff" : "var(--text-4)" }}>
                  <Sparkles size={13} /> Create skill
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
