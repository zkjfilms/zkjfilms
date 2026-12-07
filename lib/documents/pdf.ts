import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { BUSINESS_TIME_ZONE } from "../scheduling";
import {
  splitTemplate,
  summarizeAnswers,
  type DocumentSchema,
  type SignedFormData,
} from "./schema";

// WinAnsi (standard PDF fonts) can't encode arbitrary Unicode.
export function toWinAnsi(s: string): string {
  return s
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/—/g, "--")
    .replace(/–/g, "-")
    .replace(/…/g, "...")
    .replace(/ /g, " ")
    .replace(/[\x00-\x1F\x7F]/g, " ")
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, "?");
}

// Blank lines separate paragraphs; single newlines inside a paragraph are
// kept as line breaks (section headings, "Last updated" lines).
export function splitParagraphs(text: string): string[][] {
  return text
    .split(/\n\s*\n/)
    .map((para) => para.split("\n").map((l) => l.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0);
}

const MARKER_STRIP = /\{\{field:[a-z0-9_]+\}\}/g;

export async function renderSignedDocumentPdf(input: {
  schema: DocumentSchema;
  contractText: string;
  signerRole: "primary" | "partner";
  form: SignedFormData;
  signaturePng: string | null;
  signedAt: string;
  signerIp: string | null;
  contractId: string;
  signerUserAgent?: string | null;
}): Promise<Uint8Array> {
  const { schema, form } = input;
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const PAGE_W = 612;
  const PAGE_H = 792;
  const M = 54;
  const maxW = PAGE_W - 2 * M;
  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - M;

  const ensure = (h: number) => {
    if (y - h < M) {
      page = pdf.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - M;
    }
  };

  const wrap = (text: string, font: PDFFont, size: number, width: number): string[] => {
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(" ")) {
      if (!word) continue;
      const trial = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(trial, size) > width) {
        lines.push(line);
        line = word;
      } else {
        line = trial;
      }
    }
    if (line) lines.push(line);
    return lines;
  };

  const drawBlock = (
    raw: string,
    opts: { font?: PDFFont; size?: number; indent?: number; color?: ReturnType<typeof rgb>; gap?: number } = {},
  ) => {
    const font = opts.font ?? regular;
    const size = opts.size ?? 10.5;
    const indent = opts.indent ?? 0;
    const lead = size * 1.35;
    const lines = wrap(toWinAnsi(raw), font, size, maxW - indent);
    lines.forEach((ln) => {
      ensure(lead);
      y -= lead;
      page.drawText(ln, { x: M + indent, y, size, font, color: opts.color ?? rgb(0, 0, 0) });
    });
    y -= opts.gap ?? 0;
  };

  const drawParagraphs = (text: string) => {
    for (const lines of splitParagraphs(text)) {
      lines.forEach((ln, i) => drawBlock(ln, { gap: i === lines.length - 1 ? 7 : 0 }));
    }
  };

  // Title
  drawBlock(schema.title + (input.signerRole === "partner" ? " (Partner copy)" : ""), { font: bold, size: 16, gap: 10 });

  // Body
  const segments = splitTemplate(input.contractText, schema);
  if ("error" in segments) {
    drawParagraphs(input.contractText.replace(MARKER_STRIP, ""));
  } else {
    const summary = summarizeAnswers(schema, form.answers);
    for (const seg of segments) {
      if (seg.kind === "text") {
        drawParagraphs(seg.text);
        continue;
      }
      const gi = schema.groups.findIndex((g) => g.id === seg.groupId);
      const group = schema.groups[gi];
      const selected = new Set(summary[gi].selected);
      drawBlock(group.label, { font: bold, gap: 2 });
      for (const opt of group.options) {
        const mark = selected.has(opt.label) ? "[X]" : "[ ]";
        const indent = regular.widthOfTextAtSize("[X] ", 10.5) + 8;
        const lines = wrap(toWinAnsi(opt.label), regular, 10.5, maxW - indent);
        lines.forEach((ln, i) => {
          ensure(14.2);
          y -= 14.2;
          if (i === 0) page.drawText(mark, { x: M + 8, y, size: 10.5, font: regular });
          page.drawText(ln, { x: M + indent, y, size: 10.5, font: regular });
        });
      }
      y -= 7;
    }
  }

  // Signed block
  ensure(150);
  y -= 6;
  page.drawLine({ start: { x: M, y }, end: { x: PAGE_W - M, y }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) });
  y -= 6;
  drawBlock("Signed", { font: bold, size: 12, gap: 4 });

  let sigDrawn = false;
  if (input.signaturePng) {
    try {
      const b64 = input.signaturePng.slice(input.signaturePng.indexOf(",") + 1);
      const img = await pdf.embedPng(Buffer.from(b64, "base64"));
      const scale = Math.min(220 / img.width, 80 / img.height, 1e6);
      const w = img.width * scale;
      const h = img.height * scale;
      ensure(h + 6);
      y -= h;
      page.drawImage(img, { x: M, y, width: w, height: h });
      y -= 6;
      sigDrawn = true;
    } catch {
      sigDrawn = false;
    }
  }
  if (!sigDrawn) drawBlock("(signature on file)", { gap: 4 });

  const signedStr = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(input.signedAt));

  drawBlock(`Printed name: ${form.printedName}`);
  if (form.dob) drawBlock(`Date of birth: ${form.dob}`);
  drawBlock(`Email: ${form.email}`);
  drawBlock(`Signed: ${signedStr}`, { gap: 4 });
  drawBlock("Signed electronically. The signer agreed to use electronic records and signatures.", {
    size: 9,
    gap: 8,
  });
  const grey = rgb(0.45, 0.45, 0.45);
  drawBlock(`Contract ${input.contractId} · IP ${input.signerIp ?? "unknown"}`, { size: 8, color: grey });
  if (input.signerUserAgent) drawBlock(`User agent: ${input.signerUserAgent}`, { size: 8, color: grey });

  return pdf.save();
}
