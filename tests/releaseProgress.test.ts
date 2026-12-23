import { describe, expect, it } from "vitest";
import { agreedByAll, progressLabel, releaseProgress } from "@/lib/releaseProgress";
import { resolveReleaseStatus } from "@/lib/releaseStatus";
import { nextSessionFor } from "@/lib/releaseReminders";
import { MODEL_RELEASE_SCHEMA } from "@/lib/documents/modelRelease";
import { parseAdminBookingPayload } from "@/lib/adminBooking";

const doc = (o: Partial<{ signer_role: string; signed: boolean; voided_at: string | null }> = {}) => ({
  signer_role: "primary",
  signed: true,
  voided_at: null,
  ...o,
});

describe("releaseProgress", () => {
  it("single signer", () => {
    expect(releaseProgress([doc()], { couples: false })).toEqual({ required: 1, signed: 1, complete: true, missingPartner: false });
    expect(releaseProgress([doc({ signed: false })], { couples: false }).complete).toBe(false);
    expect(releaseProgress([], { couples: false })).toMatchObject({ required: 1, signed: 0, complete: false });
  });
  it("couples: needs a partner copy to exist", () => {
    const p = releaseProgress([doc()], { couples: true });
    expect(p).toEqual({ required: 2, signed: 1, complete: false, missingPartner: true });
    expect(progressLabel(p)).toBe("1 of 2 signed · partner not added");
  });
  it("couples: one of two signed, then both", () => {
    const half = releaseProgress([doc(), doc({ signer_role: "partner", signed: false })], { couples: true });
    expect(half).toMatchObject({ required: 2, signed: 1, complete: false, missingPartner: false });
    expect(progressLabel(half)).toBe("1 of 2 signed");
    const both = releaseProgress([doc(), doc({ signer_role: "partner" })], { couples: true });
    expect(both.complete).toBe(true);
    expect(progressLabel(both)).toBe("All 2 signed");
  });
  it("partner signed but client not → incomplete", () => {
    expect(releaseProgress([doc({ signed: false }), doc({ signer_role: "partner" })], { couples: true }).complete).toBe(false);
  });
  it("voided copies are ignored (a voided partner leaves the couple incomplete)", () => {
    const p = releaseProgress([doc(), doc({ signer_role: "partner", voided_at: "2026-12-01T00:00:00Z" })], { couples: true });
    expect(p).toMatchObject({ complete: false, missingPartner: true });
  });
});

describe("resolveReleaseStatus with couples", () => {
  const row = { template_type: "model_release", signed: true, signed_at: "2026-12-01T00:00:00Z", voided_at: null, signer_role: "primary" };
  it("couples with no partner copy → missing, waiting on partner", () => {
    expect(resolveReleaseStatus("b", [row], { couples: true })).toEqual({ kind: "missing", partnerUnsigned: true });
  });
  it("non-couples unchanged", () => {
    expect(resolveReleaseStatus("b", [row])).toEqual({ kind: "signed", signedAt: "2026-12-01T00:00:00Z" });
  });
});

describe("agreedByAll", () => {
  const signers = [
    { name: "Sam", answers: { medium: ["photo", "video"], visibility: ["anonymous"], style: ["lingerie", "topless", "rope"] } },
    { name: "Alex", answers: { medium: ["photo"], visibility: ["anonymous"], style: ["lingerie", "nude"] } },
  ];
  const groups = agreedByAll(MODEL_RELEASE_SCHEMA, signers);
  it("keeps only what both chose", () => {
    expect(groups[0].agreed).toEqual(["Photo"]);
    expect(groups[0].notAgreed).toEqual([{ label: "Video", chosenBy: ["Sam"] }]);
    expect(groups[2].agreed).toEqual(["Lingerie and/or underwear"]);
    expect(groups[2].notAgreed.map((n) => n.chosenBy)).toEqual([["Sam"], ["Alex"], ["Sam"]]);
  });
  it("single choice agreed only when identical", () => {
    expect(groups[1].agreed).toHaveLength(1);
    const differ = agreedByAll(MODEL_RELEASE_SCHEMA, [
      { name: "Sam", answers: { visibility: ["public"] } },
      { name: "Alex", answers: { visibility: ["private"] } },
    ]);
    expect(differ[1].agreed).toEqual([]);
    expect(differ[1].notAgreed).toHaveLength(2);
  });
});

describe("nextSessionFor", () => {
  const now = "2026-12-23T12:00:00Z";
  it("finds the booking, or the next upcoming one in its series", () => {
    const sessions = [
      { id: "a", series_id: "s", start_time: "2026-12-20T12:00:00Z" },
      { id: "b", series_id: "s", start_time: "2026-12-30T12:00:00Z" },
      { id: "c", series_id: "s", start_time: "2026-12-27T12:00:00Z" },
    ];
    expect(nextSessionFor({ id: "d", booking_id: "a", series_id: "s" }, sessions, now)?.id).toBe("c");
    expect(nextSessionFor({ id: "d", booking_id: "b", series_id: null }, sessions, now)?.id).toBe("b");
    expect(nextSessionFor({ id: "d", booking_id: "a", series_id: null }, sessions, now)).toBeNull();
  });
});

describe("parseAdminBookingPayload partner fields", () => {
  const base = {
    appointmentTypeId: "t",
    date: "2027-01-09",
    startTime: "10:00",
    endTime: "12:00",
    clientName: "sam lee",
    clientEmail: "sam@example.com",
    payment: { kind: "free" },
    sendDocument: true,
  };
  it("parses and capitalizes the partner", () => {
    const p = parseAdminBookingPayload({ ...base, partnerName: "alex kim", partnerEmail: "alex@example.com" });
    expect(p).toMatchObject({ partnerName: "Alex Kim", partnerEmail: "alex@example.com", sendDocumentRequested: true });
  });
  it("rejects a bad partner email; email without a name is dropped", () => {
    expect(parseAdminBookingPayload({ ...base, partnerName: "Alex", partnerEmail: "nope" })).toEqual({ error: "Invalid partner email." });
    expect(parseAdminBookingPayload({ ...base, partnerEmail: "alex@example.com" })).toMatchObject({ partnerName: null, partnerEmail: null });
  });
});
