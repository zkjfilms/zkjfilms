import { describe, expect, it } from "vitest";
import { parseChangePayload } from "@/lib/dayChanges";

describe("parseChangePayload", () => {
  it("accepts bulk open/closed/reset and de-duplicates dates", () => {
    expect(
      parseChangePayload(
        { dates: ["2026-12-19", "2026-12-18", "2026-12-19"], action: "open", startTime: "09:00", endTime: "17:00" },
        null,
      ),
    ).toEqual({ dates: ["2026-12-18", "2026-12-19"], action: "open", startTime: "09:00:00", endTime: "17:00:00" });
    expect(parseChangePayload({ dates: ["2026-12-18"], action: "closed" }, null)).toEqual({
      dates: ["2026-12-18"],
      action: "closed",
    });
    expect(parseChangePayload({ dates: ["2026-12-18"], action: "reset" }, null)).toEqual({
      dates: ["2026-12-18"],
      action: "reset",
    });
  });

  it("still accepts the single-day shape", () => {
    expect(parseChangePayload({ clear: true }, "2026-12-18")).toEqual({ dates: ["2026-12-18"], action: "reset" });
    expect(parseChangePayload({ isClosed: true }, "2026-12-18")).toEqual({ dates: ["2026-12-18"], action: "closed" });
  });

  it("rejects bad requests", () => {
    expect(typeof parseChangePayload({ dates: [], action: "closed" }, null)).toBe("string");
    expect(typeof parseChangePayload({ dates: ["2026-13-01"], action: "closed" }, null)).toBe("string");
    expect(typeof parseChangePayload({ dates: ["2026-12-18"], action: "open", startTime: "17:00", endTime: "09:00" }, null)).toBe("string");
    expect(typeof parseChangePayload({ dates: ["2026-12-18"], action: "delete" }, null)).toBe("string");
    const tooMany = Array.from({ length: 401 }, () => "2026-12-18");
    expect(typeof parseChangePayload({ dates: tooMany, action: "closed" }, null)).toBe("string");
  });
});
