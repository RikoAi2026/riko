/* Inline KB citations are OFF: the KB still informs the answer, but per-sentence source
   tags are not printed (on today's Tally-help corpus the model misattributes them; sources
   surface in the "Why this answer" trace). stripInlineCitations is the pure guard that
   removes any [KB: …] tag a synthesis turn still emits — and any un-prefixed citation that
   resolves to a retrieved hit — while leaving genuine non-citation brackets alone. */
import { describe, it, expect } from "vitest";
import { stripInlineCitations, type KbHit } from "@/lib/riko-brain";

const hit = (title: string, sourceHref?: string, extra: Partial<KbHit> = {}): KbHit => ({
  title,
  similarity: 0.9,
  content: "some guidance text",
  ...(sourceHref ? { sourceHref } : {}),
  ...extra,
});

describe("stripInlineCitations — inline cites removed (sources live in the trace)", () => {
  it("strips a linked [KB: title](href) tag, keeping the prose", () => {
    const out = stripInlineCitations(
      "Cut indirect costs before a price hike [KB: selling prices](https://x/sp).",
      [hit("selling prices", "https://x/sp")],
    );
    expect(out).toBe("Cut indirect costs before a price hike.");
    expect(out).not.toMatch(/\[KB:|https?:/);
  });

  it("strips a bare [KB: title] tag", () => {
    const out = stripInlineCitations("Reactivate dormant customers [KB: churn playbook].", [hit("churn playbook")]);
    expect(out).toBe("Reactivate dormant customers.");
  });

  it("strips a bare [https://url] citation that resolves to a retrieved hit", () => {
    const url = "https://help.tallysolutions.com/ratio-analysis-tally/";
    const out = stripInlineCitations(`A current ratio below 1 signals strain. [${url}]`, [hit(url, url)]);
    expect(out).toBe("A current ratio below 1 signals strain.");
  });

  it("leaves a genuine non-citation bracket untouched", () => {
    const out = stripInlineCitations("The result [see appendix] holds.", [hit("GST rules", "https://x/gst")]);
    expect(out).toBe("The result [see appendix] holds.");
  });

  it("strips multiple cites while preserving the sentence flow", () => {
    const out = stripInlineCitations(
      "Diversify the base [KB: concentration risk]; verify the spike [KB: revenue trends].",
      [hit("concentration risk"), hit("revenue trends")],
    );
    expect(out).toBe("Diversify the base; verify the spike.");
  });

  it("no tags → returned unchanged", () => {
    expect(stripInlineCitations("Your net margin was -24.7% this year.", [])).toBe(
      "Your net margin was -24.7% this year.",
    );
  });
});
