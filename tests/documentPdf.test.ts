import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import { renderSignedDocumentPdf, splitParagraphs } from "@/lib/documents/pdf";
import { MODEL_RELEASE_SCHEMA } from "@/lib/documents/modelRelease";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const ids = MODEL_RELEASE_SCHEMA.groups.map((g) => g.id);
const text = [
  "First paragraph “quoted” — dash.",
  ...ids.map((id) => `{{field:${id}}}`),
  "Last paragraph.",
].join("\n\n");

const answers = Object.fromEntries(MODEL_RELEASE_SCHEMA.groups.map((g) => [g.id, [g.options[0].id]]));

const base = {
  schema: MODEL_RELEASE_SCHEMA,
  contractText: text,
  signerRole: "primary" as const,
  form: { answers, printedName: "Jane Doe", dob: "1990-01-02", email: "jane@example.com" },
  signaturePng: PNG,
  signedAt: "2026-12-07T18:00:00.000Z",
  signerIp: "1.2.3.4",
  contractId: "abc-123",
};

describe("splitParagraphs", () => {
  it("keeps single newlines as separate lines and blank lines as paragraph breaks", () => {
    expect(splitParagraphs("1. MEDIA\nBody text here.\n\nLast updated: x\n\n\n")).toEqual([
      ["1. MEDIA", "Body text here."],
      ["Last updated: x"],
    ]);
  });
});

describe("renderSignedDocumentPdf", () => {
  it("renders a valid PDF", async () => {
    const bytes = await renderSignedDocumentPdf(base);
    expect(Buffer.from(bytes.slice(0, 4)).toString()).toBe("%PDF");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(1);
  });
  it("renders without a signature image", async () => {
    const bytes = await renderSignedDocumentPdf({ ...base, signaturePng: null, signerRole: "partner", signerIp: null });
    expect(Buffer.from(bytes.slice(0, 4)).toString()).toBe("%PDF");
  });
  it("does not throw on a bad signature image", async () => {
    const bytes = await renderSignedDocumentPdf({ ...base, signaturePng: "data:image/png;base64,AAAA" });
    expect(Buffer.from(bytes.slice(0, 4)).toString()).toBe("%PDF");
  });
  it("falls back when markers are unknown", async () => {
    const bytes = await renderSignedDocumentPdf({ ...base, contractText: "Hi {{field:nope}} there" });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(1);
  });
  it("handles control characters in signer fields", async () => {
    const bytes = await renderSignedDocumentPdf({
      ...base,
      form: { ...base.form, printedName: "A\nB\r", email: "a\t@example.com", dob: "1990\n-01-02" },
    });
    expect(Buffer.from(bytes.slice(0, 4)).toString()).toBe("%PDF");
  });
  it("paginates long text", async () => {
    const long = Array.from({ length: 200 }, (_, i) => `Paragraph ${i} lorem ipsum dolor sit amet.`).join("\n\n");
    const bytes = await renderSignedDocumentPdf({ ...base, contractText: long });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
});
