import { describe, expect, it } from "vitest";
import { resolveReleaseStatus } from "@/lib/releaseStatus";

const row = (o: Partial<{ template_type: string; signed: boolean; signed_at: string | null; voided_at: string | null; signer_role: string }>) => ({
  template_type: "model_release", signed: true, signed_at: "2026-11-03T15:00:00Z", voided_at: null, signer_role: "primary", ...o,
});

describe("resolveReleaseStatus", () => {
  it("no booking", () => {
    expect(resolveReleaseStatus(null, [])).toEqual({ kind: "no_booking" });
  });
  it("signed model release", () => {
    expect(resolveReleaseStatus("b", [row({})])).toEqual({ kind: "signed", signedAt: "2026-11-03T15:00:00Z" });
  });
  it("latest signed one wins", () => {
    expect(resolveReleaseStatus("b", [row({ signed_at: "2026-10-01T00:00:00Z" }), row({ signed_at: "2026-11-05T00:00:00Z" })]))
      .toEqual({ kind: "signed", signedAt: "2026-11-05T00:00:00Z" });
  });
  it("voided, unsigned, or other templates don't count", () => {
    expect(resolveReleaseStatus("b", [row({ voided_at: "2026-11-04T00:00:00Z" })])).toEqual({ kind: "missing" });
    expect(resolveReleaseStatus("b", [row({ signed: false, signed_at: null })])).toEqual({ kind: "missing" });
    expect(resolveReleaseStatus("b", [row({ template_type: "boudoir_contract" })])).toEqual({ kind: "missing" });
    expect(resolveReleaseStatus("b", [])).toEqual({ kind: "missing" });
  });
});

describe("resolveReleaseStatus — couples bookings need both signatures", () => {
  const partner = (o = {}) => row({ signer_role: "partner", signed_at: "2026-11-04T10:00:00Z", ...o });
  it("primary + partner both signed → signed, at the later signature", () => {
    expect(resolveReleaseStatus("b", [row({}), partner()])).toEqual({ kind: "signed", signedAt: "2026-11-04T10:00:00Z" });
  });
  it("partner copy unsigned → missing, flagged as waiting on the partner", () => {
    expect(resolveReleaseStatus("b", [row({}), partner({ signed: false, signed_at: null })]))
      .toEqual({ kind: "missing", partnerUnsigned: true });
  });
  it("partner signed but primary not → missing", () => {
    expect(resolveReleaseStatus("b", [row({ signed: false, signed_at: null }), partner()])).toEqual({ kind: "missing" });
    expect(resolveReleaseStatus("b", [partner()])).toEqual({ kind: "missing" });
  });
  it("a voided partner copy is ignored", () => {
    expect(resolveReleaseStatus("b", [row({}), partner({ signed: false, signed_at: null, voided_at: "2026-11-04T00:00:00Z" })]))
      .toEqual({ kind: "signed", signedAt: "2026-11-03T15:00:00Z" });
  });
});
