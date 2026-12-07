import { describe, expect, it } from "vitest";
import {
  businessLocalToUtcIso,
  utcIsoToBusinessDate,
  utcIsoToBusinessTime,
} from "@/lib/scheduling";

describe("utcIsoToBusinessTime", () => {
  it("round-trips business-local date and time", () => {
    for (const [d, t] of [
      ["2026-07-04", "19:30"],
      ["2026-12-06", "00:00"],
      ["2026-12-06", "09:05"],
    ]) {
      const iso = businessLocalToUtcIso(d, t);
      expect(utcIsoToBusinessDate(iso)).toBe(d);
      expect(utcIsoToBusinessTime(iso)).toBe(t);
    }
  });
});
