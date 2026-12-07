import { describe, expect, it } from "vitest";
import { ilikeExact, leadReleaseState, pickInquiryDocument, sameSigner } from "@/lib/documents/delivery";

type Row = {
  id: string;
  client_name: string;
  client_email: string | null;
  signed: boolean;
  created_at: string;
  booking_id: string | null;
  appointment_date: string | null;
};

const row = (over: Partial<Row>): Row => ({
  id: "x",
  client_name: "Jane Doe",
  client_email: "jane@example.com",
  signed: false,
  created_at: "2026-12-01T00:00:00Z",
  booking_id: null,
  appointment_date: null,
  ...over,
});

describe("pickInquiryDocument", () => {
  it("matches email case-insensitively and ignores other emails", () => {
    const rows = [row({ id: "a", client_email: "other@example.com" }), row({ id: "b", client_email: " Jane@Example.com " })];
    expect(pickInquiryDocument(rows, "JANE@example.com", "Jane Doe")?.id).toBe("b");
  });

  it("prefers a signed release over a newer unsigned one", () => {
    const rows = [
      row({ id: "new-unsigned", created_at: "2026-12-05T00:00:00Z" }),
      row({ id: "old-signed", signed: true, created_at: "2026-11-01T00:00:00Z" }),
    ];
    expect(pickInquiryDocument(rows, "jane@example.com", "Jane Doe")?.id).toBe("old-signed");
  });

  it("takes the newest when signed status is equal", () => {
    const rows = [row({ id: "older" }), row({ id: "newer", created_at: "2026-12-06T00:00:00Z" })];
    expect(pickInquiryDocument(rows, "jane@example.com", "Jane Doe")?.id).toBe("newer");
  });

  it("returns null when nothing matches", () => {
    expect(pickInquiryDocument([row({ client_email: null })], "jane@example.com", "Jane Doe")).toBeNull();
  });
});

describe("pickInquiryDocument — shared inbox", () => {
  it("won't attach another person's release from the same email", () => {
    expect(pickInquiryDocument([row({ client_name: "John Doe" })], "jane@example.com", "Jane Doe")).toBeNull();
  });

  it("accepts a first-name-only lead for the full-name booking", () => {
    expect(pickInquiryDocument([row({ id: "a", client_name: "jane" })], "jane@example.com", "Jane Doe")?.id).toBe("a");
  });
});

describe("sameSigner", () => {
  it("matches case, accents and spacing differences", () => {
    expect(sameSigner("  José  Martínez ", "jose martinez")).toBe(true);
  });
  it("rejects different last names", () => {
    expect(sameSigner("Jane Doe", "Jane Smith")).toBe(false);
  });
  it("rejects different first names", () => {
    expect(sameSigner("Jane Doe", "John Doe")).toBe(false);
  });
  it("tolerates a middle name", () => {
    expect(sameSigner("Jane Ann Doe", "Jane Doe")).toBe(true);
  });
  it("rejects blank names", () => {
    expect(sameSigner("", "Jane")).toBe(false);
  });
});

describe("ilikeExact", () => {
  it("escapes LIKE and PostgREST wildcards and trims", () => {
    expect(ilikeExact(" a_b%c*d\\e@x.com ")).toBe("a\\_b\\%c\\*d\\\\e@x.com");
  });
});

describe("leadReleaseState", () => {
  const now = new Date("2026-12-07T18:00:00Z");

  it("finds an unbooked unsigned release as open", () => {
    const s = leadReleaseState([row({ id: "a" })], "jane@example.com", now);
    expect(s.open?.id).toBe("a");
    expect(s.signed).toBeNull();
  });

  it("counts an unsigned release for an upcoming booking as open", () => {
    const s = leadReleaseState(
      [row({ id: "a", booking_id: "b1", appointment_date: "2026-12-20T16:00:00Z" })],
      "jane@example.com",
      now,
    );
    expect(s.open?.id).toBe("a");
  });

  it("ignores releases for sessions that already happened", () => {
    const s = leadReleaseState(
      [
        row({ id: "past-unsigned", booking_id: "b1", appointment_date: "2026-10-01T16:00:00Z" }),
        row({ id: "past-signed", signed: true, booking_id: "b2", appointment_date: "2026-09-01T16:00:00Z" }),
      ],
      "jane@example.com",
      now,
    );
    expect(s.open).toBeNull();
    expect(s.signed).toBeNull();
  });

  it("reports a release signed before booking", () => {
    const s = leadReleaseState([row({ id: "a", signed: true })], "jane@example.com", now);
    expect(s.open).toBeNull();
    expect(s.signed?.id).toBe("a");
  });
});
