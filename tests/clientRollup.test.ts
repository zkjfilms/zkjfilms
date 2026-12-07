import { describe, expect, it } from "vitest";
import { buildClientRollups, groupByDay, isUpcoming } from "@/lib/clientRollup";

const now = new Date("2026-12-07T18:00:00Z");
const row = (o: Partial<Parameters<typeof buildClientRollups>[0][number]>) => ({
  id: "x",
  client_name: "Jane",
  client_email: "jane@example.com",
  client_phone: null,
  start_time: "2026-12-01T15:00:00Z",
  end_time: "2026-12-01T16:00:00Z",
  amount_paid_cents: null,
  typeName: "Portrait",
  needsDocument: false,
  documentUnsigned: false,
  ...o,
});

describe("isUpcoming", () => {
  it("counts a session in progress as upcoming and an ended one as past", () => {
    expect(isUpcoming("2026-12-07T18:30:00Z", now)).toBe(true);
    expect(isUpcoming("2026-12-07T18:00:00Z", now)).toBe(false);
  });
});

describe("buildClientRollups", () => {
  it("passes document flags through to upcoming sessions only", () => {
    const { upcoming } = buildClientRollups(
      [
        row({ id: "u1", start_time: "2026-12-10T15:00:00Z", end_time: "2026-12-10T16:00:00Z", needsDocument: true, documentUnsigned: true }),
        row({ id: "u2", start_time: "2026-12-11T15:00:00Z", end_time: "2026-12-11T16:00:00Z", needsDocument: true, documentUnsigned: false }),
        row({ id: "u3", start_time: "2026-12-12T15:00:00Z", end_time: "2026-12-12T16:00:00Z" }),
      ],
      now,
    );
    expect(upcoming.map((s) => [s.id, s.needsDocument, s.documentUnsigned])).toEqual([
      ["u1", true, true],
      ["u2", true, false],
      ["u3", false, false],
    ]);
  });

  it("splits each client's sessions into next/upcoming and last/past", () => {
    const { clients, upcoming } = buildClientRollups(
      [
        row({ id: "past1", start_time: "2026-11-01T15:00:00Z", end_time: "2026-11-01T16:00:00Z", amount_paid_cents: 5000 }),
        row({ id: "fut2", start_time: "2026-12-20T15:00:00Z", end_time: "2026-12-20T16:00:00Z" }),
        row({ id: "fut1", start_time: "2026-12-10T15:00:00Z", end_time: "2026-12-10T16:00:00Z" }),
        row({ id: "past2", start_time: "2026-12-01T15:00:00Z", end_time: "2026-12-01T16:00:00Z", amount_paid_cents: 2500 }),
      ],
      now,
    );
    expect(clients).toHaveLength(1);
    const c = clients[0];
    expect(c.nextSession?.id).toBe("fut1");
    expect(c.lastSession?.id).toBe("past2");
    expect(c.upcoming.map((s) => s.id)).toEqual(["fut1", "fut2"]);
    expect(c.past.map((s) => s.id)).toEqual(["past2", "past1"]);
    expect(c.bookingCount).toBe(4);
    expect(c.totalPaidCents).toBe(7500);
    expect(upcoming.map((s) => s.id)).toEqual(["fut1", "fut2"]);
  });

  it("puts clients with an upcoming session first, soonest first, then by last session", () => {
    const { clients } = buildClientRollups(
      [
        row({ id: "a", client_name: "Recent", client_email: "r@x.co", start_time: "2026-12-05T15:00:00Z", end_time: "2026-12-05T16:00:00Z" }),
        row({ id: "b", client_name: "Later", client_email: "l@x.co", start_time: "2026-12-30T15:00:00Z", end_time: "2026-12-30T16:00:00Z" }),
        row({ id: "c", client_name: "Old", client_email: "o@x.co", start_time: "2026-10-05T15:00:00Z", end_time: "2026-10-05T16:00:00Z" }),
        row({ id: "d", client_name: "Soon", client_email: null, start_time: "2026-12-08T15:00:00Z", end_time: "2026-12-08T16:00:00Z" }),
      ],
      now,
    );
    expect(clients.map((c) => c.name)).toEqual(["Soon", "Later", "Recent", "Old"]);
  });

  it("takes contact details from the client's most recent booking", () => {
    const { clients } = buildClientRollups(
      [
        row({ id: "1", client_name: "Jane Old", client_phone: "111", start_time: "2026-10-01T15:00:00Z", end_time: "2026-10-01T16:00:00Z" }),
        row({ id: "2", client_name: "Jane New", client_phone: "222", start_time: "2026-12-20T15:00:00Z", end_time: "2026-12-20T16:00:00Z" }),
      ],
      now,
    );
    expect(clients[0]).toMatchObject({ name: "Jane New", phone: "222" });
  });
});

describe("groupByDay", () => {
  it("groups consecutive sessions by day", () => {
    const g = groupByDay(
      [{ startTime: "2026-12-08T15:00:00Z" }, { startTime: "2026-12-08T19:00:00Z" }, { startTime: "2026-12-09T15:00:00Z" }],
      (iso) => iso.slice(0, 10),
    );
    expect(g.map((x) => [x.date, x.sessions.length])).toEqual([["2026-12-08", 2], ["2026-12-09", 1]]);
  });
});
