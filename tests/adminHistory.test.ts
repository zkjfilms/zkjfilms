import { describe, expect, it } from "vitest";
import { mergeHistory } from "@/lib/admin/history";
import { describeRefund } from "@/lib/bookingActivity";
import { unresolvedFailures } from "@/lib/admin/attention";

describe("mergeHistory", () => {
  it("merges activity and emails newest first, flagging failures", () => {
    const items = mergeHistory(
      [{ id: "1", created_at: "2026-12-10T10:00:00Z", actor: "client", summary: "Booked online by client" }],
      [
        { id: "2", created_at: "2026-12-10T10:00:05Z", kind: "booking_confirmed", to_email: "a@b.co", status: "sent", error: null },
        { id: "3", created_at: "2026-12-12T09:00:00Z", kind: "session_reminder", to_email: "a@b.co", status: "failed", error: "Bounced" },
      ],
    );
    expect(items.map((i) => i.id)).toEqual(["e-3", "e-2", "a-1"]);
    expect(items[0]).toMatchObject({ failed: true, error: "Bounced" });
    expect(items[0].text).toBe("Email FAILED: Session reminder → a@b.co");
    expect(items[1].text).toBe("Email sent: Booking confirmation → a@b.co");
  });
});

describe("describeRefund", () => {
  it("describes each outcome", () => {
    expect(describeRefund({ kind: "none" })).toBe("no refund");
    expect(describeRefund({ kind: "failed", error: "x" })).toMatch(/FAILED/);
    expect(describeRefund({ kind: "refunded", refundedCents: 10000, feeCents: null, paidCents: 10000 })).toBe("refunded $100.00 in full");
    expect(describeRefund({ kind: "refunded", refundedCents: 9680, feeCents: 320, paidCents: 10000 })).toBe(
      "refunded $96.80 ($3.20 card fee kept)",
    );
    expect(describeRefund({ kind: "refunded", refundedCents: 2500, feeCents: null, paidCents: 10000 })).toBe(
      "refunded $25.00 of $100.00",
    );
    expect(describeRefund({ kind: "refunded", refundedCents: 0, feeCents: null, paidCents: 10000 })).toBe("no refund ($100.00 kept)");
  });
});


describe("unresolvedFailures", () => {
  const base = { to_email: "a@b.co", error: null, booking_id: "b1", gallery_id: null, invoice_id: null, contract_id: null };
  it("drops failures followed by a successful send of the same email", () => {
    const rows = [
      { ...base, id: "1", created_at: "2026-12-10T10:00:00Z", kind: "session_reminder", status: "failed" as const },
      { ...base, id: "2", created_at: "2026-12-10T11:00:00Z", kind: "session_reminder", status: "sent" as const },
      { ...base, id: "3", created_at: "2026-12-11T10:00:00Z", kind: "booking_confirmed", status: "failed" as const },
    ];
    expect(unresolvedFailures(rows).map((r) => r.id)).toEqual(["3"]);
  });
});
