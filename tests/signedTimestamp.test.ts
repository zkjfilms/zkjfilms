import { describe, expect, it } from "vitest";
import { formatSignedTimestamp } from "@/lib/format";

// The signed-document view crashed in production: dateStyle/timeStyle can't
// be combined with timeZoneName ("TypeError: Invalid option").
describe("formatSignedTimestamp", () => {
  it("formats in the studio's time zone with the zone name", () => {
    expect(formatSignedTimestamp("2026-12-11T02:33:29.000Z")).toBe("December 10, 2026 at 8:33 PM CST");
  });
});
