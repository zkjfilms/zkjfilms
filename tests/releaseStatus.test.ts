import { describe, expect, it } from "vitest";
import { resolveReleaseStatus } from "@/lib/releaseStatus";

const row = (o: Partial<{ template_type: string; signed: boolean; signed_at: string | null; voided_at: string | null }>) => ({
  template_type: "model_release", signed: true, signed_at: "2026-11-03T15:00:00Z", voided_at: null, ...o,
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
