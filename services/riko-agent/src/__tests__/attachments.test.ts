import { describe, it, expect } from "vitest";
import { sanitizeAttachments, renderAttachments, MAX_ATTACHMENTS, MAX_RAWTEXT_CHARS, MAX_LINE_ITEMS } from "../attachments";

describe("sanitizeAttachments — defensive coercion of the wire payload", () => {
  it("returns [] for non-array / junk input", () => {
    expect(sanitizeAttachments(undefined)).toEqual([]);
    expect(sanitizeAttachments(null)).toEqual([]);
    expect(sanitizeAttachments("nope")).toEqual([]);
    expect(sanitizeAttachments({})).toEqual([]);
  });

  it("drops entries without a fileName", () => {
    const out = sanitizeAttachments([{ rawText: "x" }, { fileName: "  " }, { fileName: "a.pdf" }]);
    expect(out.map((a) => a.fileName)).toEqual(["a.pdf"]);
  });

  it("bounds raw text, line items, and attachment count", () => {
    const big = "x".repeat(MAX_RAWTEXT_CHARS + 500);
    const many = Array.from({ length: MAX_ATTACHMENTS + 5 }, (_, i) => ({
      fileName: `f${i}.pdf`, rawText: big,
      lineItems: Array.from({ length: MAX_LINE_ITEMS + 4 }, (_, k) => ({ description: `li${k}` })),
    }));
    const out = sanitizeAttachments(many);
    expect(out.length).toBe(MAX_ATTACHMENTS);
    expect(out[0].rawText!.length).toBe(MAX_RAWTEXT_CHARS);
    expect(out[0].lineItems!.length).toBe(MAX_LINE_ITEMS);
  });

  it("coerces missing finance/lineItems to safe defaults", () => {
    const [a] = sanitizeAttachments([{ fileName: "b.pdf" }]);
    expect(a.finance).toBeDefined();
    expect(a.finance!.totalAmount).toBeNull();
    expect(a.lineItems).toEqual([]);
  });
});

describe("renderAttachments — the prompt block", () => {
  it("is empty when there are no attachments", () => {
    expect(renderAttachments([])).toBe("");
  });

  it("renders header, file, fields, and verbatim text", () => {
    const block = renderAttachments(sanitizeAttachments([{
      fileName: "IDBI Mar'24.pdf", documentType: "bank statement", confidence: 0.92,
      rawText: "Opening balance 1,00,000\nNEFT credit 50,000",
      finance: { totalAmount: "1,50,000", currency: "INR", counterpartyName: "IDBI Bank" },
      lineItems: [{ description: "NEFT credit", totalAmount: "50,000" }],
      extractedAt: 1,
    }]));
    expect(block).toContain("UPLOADED FILES IN THIS SESSION");
    expect(block).toContain("IDBI Mar'24.pdf");
    expect(block).toContain("document type: bank statement");
    expect(block).toContain("confidence: 92%");
    expect(block).toContain("counterparty: IDBI Bank");
    expect(block).toContain("total: INR 1,50,000");
    expect(block).toContain("full document text");
    expect(block).toContain("Opening balance 1,00,000");
  });

  it("marks the most recent attachment and orders oldest→newest", () => {
    const block = renderAttachments(sanitizeAttachments([
      { fileName: "old.pdf", extractedAt: 1 },
      { fileName: "new.pdf", extractedAt: 2 },
    ]));
    expect(block.indexOf("old.pdf")).toBeLessThan(block.indexOf("new.pdf"));
    expect(block).toContain("new.pdf [MOST RECENT ATTACHMENT]");
    expect(block).not.toContain("old.pdf [MOST RECENT ATTACHMENT]");
  });

  it("flags low extractor confidence and marks truncated text", () => {
    const block = renderAttachments(sanitizeAttachments([{
      fileName: "blurry.pdf", confidence: 0.4, rawText: "y".repeat(MAX_RAWTEXT_CHARS + 100),
    }]));
    expect(block).toContain("⚠ CAUTION");
    expect(block).toContain("(truncated)");
  });
});
