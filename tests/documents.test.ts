import { describe, it, expect } from "vitest";
import {
  getDocumentSchema,
  splitTemplate,
  missingMarkers,
  ageOn,
  validateSubmission,
  summarizeAnswers,
  hasUnsignedDocument,
} from "@/lib/documents/schema";

const schema = getDocumentSchema("model_release")!;

describe("getDocumentSchema", () => {
  it("returns the model release", () => {
    expect(schema.type).toBe("model_release");
  });
  it("returns null for unknown types", () => {
    expect(getDocumentSchema("nope")).toBeNull();
    expect(getDocumentSchema("booking_agreement")).toBeNull();
  });
});

describe("splitTemplate", () => {
  it("returns segments in order", () => {
    expect(splitTemplate("a {{field:medium}} b", schema)).toEqual([
      { kind: "text", text: "a " },
      { kind: "field", groupId: "medium" },
      { kind: "text", text: " b" },
    ]);
  });
  it("errors on unknown field", () => {
    const r = splitTemplate("x {{field:zzz}}", schema);
    expect("error" in r).toBe(true);
  });
  it("returns one text segment without markers", () => {
    expect(splitTemplate("plain", schema)).toEqual([{ kind: "text", text: "plain" }]);
  });
});

describe("missingMarkers", () => {
  it("lists missing group ids", () => {
    expect(missingMarkers("{{field:medium}}", schema)).toEqual(["visibility", "style"]);
  });
  it("is empty when all present", () => {
    expect(missingMarkers("{{field:medium}}{{field:visibility}}{{field:style}}", schema)).toEqual([]);
  });
});

describe("ageOn", () => {
  it("handles birthdays", () => {
    expect(ageOn("2008-12-07", "2026-12-07")).toBe(18);
    expect(ageOn("2008-12-08", "2026-12-07")).toBe(17);
  });
  it("treats Feb 29 as Mar 1 in non-leap years", () => {
    expect(ageOn("2008-02-29", "2026-02-28")).toBe(17);
    expect(ageOn("2008-02-29", "2026-03-01")).toBe(18);
  });
});

describe("validateSubmission", () => {
  const base = () => ({
    answers: { medium: ["photo"], visibility: ["anonymous"], style: ["lingerie", "topless"] } as Record<string, unknown>,
    printedName: " Jane Doe ",
    dob: "1990-05-01",
    email: " jane@example.com ",
    signaturePng: "data:image/png;base64,iVBORw0KGgo=",
    eConsent: true,
  });
  const run = (over: Record<string, unknown> = {}) => validateSubmission({ ...base(), ...over }, schema, "2026-12-07");
  const withAnswers = (a: Record<string, unknown>) => run({ answers: { ...base().answers, ...a } });

  it("accepts the base body and trims", () => {
    const r = run();
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.printedName).toBe("Jane Doe");
      expect(r.value.email).toBe("jane@example.com");
      expect(r.value.answers.style).toEqual(["lingerie", "topless"]);
    }
  });
  it("rejects empty medium", () => expect(withAnswers({ medium: [] }).ok).toBe(false));
  it("rejects visibility with 0 or 2", () => {
    expect(withAnswers({ visibility: [] }).ok).toBe(false);
    expect(withAnswers({ visibility: ["public", "private"] }).ok).toBe(false);
  });
  it("rejects unknown option id", () => expect(withAnswers({ style: ["bogus"] }).ok).toBe(false));
  it("rejects unknown group key", () => expect(withAnswers({ extra: ["x"] }).ok).toBe(false));
  it("rejects empty name", () => expect(run({ printedName: "  " }).ok).toBe(false));
  it("rejects bad email", () => expect(run({ email: "nope" }).ok).toBe(false));
  it("rejects missing dob", () => expect(run({ dob: undefined }).ok).toBe(false));
  it("rejects 17 year old", () => expect(run({ dob: "2008-12-08" }).ok).toBe(false));
  it("rejects malformed dob", () => expect(run({ dob: "1990-13-01" }).ok).toBe(false));
  it("rejects future dob", () => expect(run({ dob: "2027-01-01" }).ok).toBe(false));
  it("rejects non-png signature", () => expect(run({ signaturePng: "data:image/jpeg;base64,AAAA" }).ok).toBe(false));
  it("rejects oversized signature", () =>
    expect(run({ signaturePng: "data:image/png;base64," + "A".repeat(280_000) }).ok).toBe(false));
  it("rejects overlong name and email", () => {
    expect(run({ printedName: "A".repeat(201) }).ok).toBe(false);
    expect(run({ printedName: "A".repeat(200) }).ok).toBe(true);
    expect(run({ email: "a".repeat(250) + "@b.co" }).ok).toBe(false);
  });
  it("rejects a signature that isn't PNG data", () =>
    expect(run({ signaturePng: "data:image/png;base64,AAAAAAAAAAAA" }).ok).toBe(false));
  it("rejects eConsent false", () => expect(run({ eConsent: false }).ok).toBe(false));
  it("rejects non-object body", () => {
    expect(validateSubmission("x", schema, "2026-12-07").ok).toBe(false);
    expect(validateSubmission(null, schema, "2026-12-07").ok).toBe(false);
  });
  it("normalizes empty or missing style to []", () => {
    for (const a of [{ ...base().answers, style: [] }, { medium: ["photo"], visibility: ["public"] }]) {
      const r = run({ answers: a });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.value.answers.style).toEqual([]);
    }
  });
});

describe("summarizeAnswers", () => {
  it("returns groups and labels in schema order", () => {
    const s = summarizeAnswers(schema, { medium: ["video", "photo"], visibility: ["public"] });
    expect(s.map((x) => x.groupLabel)).toEqual(["Medium", "Visibility (choose one)", "Content"]);
    expect(s[0].selected).toEqual(["Photo", "Video"]);
    expect(s[2].selected).toEqual([]);
  });
});

describe("hasUnsignedDocument", () => {
  it("works", () => {
    expect(hasUnsignedDocument([])).toBe(false);
    expect(hasUnsignedDocument([{ signed: true, voided_at: null }])).toBe(false);
    expect(hasUnsignedDocument([{ signed: false, voided_at: "x" }])).toBe(false);
    expect(
      hasUnsignedDocument([{ signed: true, voided_at: null }, { signed: false, voided_at: null }]),
    ).toBe(true);
  });
});

import { snapshotSchema } from "@/lib/documents/schema";
import { MODEL_RELEASE_SCHEMA as MR_SNAPSHOT } from "@/lib/documents/modelRelease";

describe("snapshotSchema", () => {
  it("null form_schema is legacy even for a registered template type", () => {
    expect(snapshotSchema({ form_schema: null })).toBeNull();
  });
  it("uses the snapshot when present", () => {
    expect(snapshotSchema({ form_schema: MR_SNAPSHOT })).toEqual(MR_SNAPSHOT);
  });
  it("rejects malformed snapshots", () => {
    expect(snapshotSchema({ form_schema: {} })).toBeNull();
  });
});
