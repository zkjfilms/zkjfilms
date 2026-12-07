import { describe, expect, it } from "vitest";
import {
  type AvailabilitySchedule,
  describeSchedules,
  hoursFromSchedules,
  openingHoursFromSchedules,
  parseScheduleInput,
  scheduleCoversDate,
  upcomingOccurrences,
} from "@/lib/schedules";
import { resolveHoursForDate } from "@/lib/scheduling";

const studioWeekends: AvailabilitySchedule = {
  name: "Studio weekends",
  daysOfWeek: [0, 5, 6],
  startTime: "09:00:00",
  endTime: "17:00:00",
  everyNWeeks: 2,
  anchorDate: "2026-12-11", // Friday
  startsOn: "2026-12-11",
  endsOn: null,
  active: true,
};

describe("scheduleCoversDate", () => {
  it("opens the anchored Fri–Sun block, including the Sunday", () => {
    expect(scheduleCoversDate(studioWeekends, "2026-12-11")).toBe(true);
    expect(scheduleCoversDate(studioWeekends, "2026-12-12")).toBe(true);
    expect(scheduleCoversDate(studioWeekends, "2026-12-13")).toBe(true);
  });

  it("skips the following weekend and returns the one after", () => {
    expect(scheduleCoversDate(studioWeekends, "2026-12-18")).toBe(false);
    expect(scheduleCoversDate(studioWeekends, "2026-12-20")).toBe(false);
    expect(scheduleCoversDate(studioWeekends, "2026-12-25")).toBe(true);
    expect(scheduleCoversDate(studioWeekends, "2026-12-27")).toBe(true);
  });

  it("stays on cycle across the DST change and the new year", () => {
    // 2027-03-14 is the US spring-forward Sunday; 12-11 + 12 weeks = 2027-03-05 (open).
    expect(scheduleCoversDate(studioWeekends, "2027-03-12")).toBe(false);
    expect(scheduleCoversDate(studioWeekends, "2027-03-05")).toBe(true);
    expect(scheduleCoversDate(studioWeekends, "2027-03-07")).toBe(true);
    expect(scheduleCoversDate(studioWeekends, "2027-03-19")).toBe(true);
    expect(scheduleCoversDate(studioWeekends, "2027-03-21")).toBe(true);
  });

  it("ignores weekdays, dates before the start, after the end, and paused schedules", () => {
    expect(scheduleCoversDate(studioWeekends, "2026-12-10")).toBe(false);
    expect(scheduleCoversDate(studioWeekends, "2026-11-27")).toBe(false);
    const ended = { ...studioWeekends, endsOn: "2026-12-12" };
    expect(scheduleCoversDate(ended, "2026-12-12")).toBe(true);
    expect(scheduleCoversDate(ended, "2026-12-13")).toBe(false);
    expect(scheduleCoversDate({ ...studioWeekends, active: false }, "2026-12-11")).toBe(false);
  });

  it("handles a weekly schedule", () => {
    const weekly = { ...studioWeekends, daysOfWeek: [2, 4], everyNWeeks: 1, anchorDate: "2026-12-08", startsOn: "2026-12-08" };
    expect(scheduleCoversDate(weekly, "2026-12-08")).toBe(true);
    expect(scheduleCoversDate(weekly, "2026-12-15")).toBe(true);
    expect(scheduleCoversDate(weekly, "2026-12-16")).toBe(false);
  });
});

describe("hoursFromSchedules", () => {
  it("returns the schedule's hours or null", () => {
    expect(hoursFromSchedules("2026-12-12", [studioWeekends])).toEqual({
      startTime: "09:00:00",
      endTime: "17:00:00",
    });
    expect(hoursFromSchedules("2026-12-19", [studioWeekends])).toBeNull();
  });

  it("merges overlapping schedules to the widest window", () => {
    const evening = { ...studioWeekends, name: "Evening", startTime: "16:00", endTime: "20:00", everyNWeeks: 1 };
    expect(hoursFromSchedules("2026-12-12", [studioWeekends, evening])).toEqual({
      startTime: "09:00:00",
      endTime: "20:00:00",
    });
    expect(hoursFromSchedules("2026-12-19", [studioWeekends, evening])).toEqual({
      startTime: "16:00:00",
      endTime: "20:00:00",
    });
  });
});

describe("resolveHoursForDate", () => {
  it("lets a day change win over the schedule", () => {
    const overrides = [
      { date: "2026-12-12", startTime: null, endTime: null, isClosed: true },
      { date: "2026-12-19", startTime: "12:00:00", endTime: "15:00:00", isClosed: false },
    ];
    expect(resolveHoursForDate("2026-12-12", [studioWeekends], overrides)).toBeNull();
    expect(resolveHoursForDate("2026-12-19", [studioWeekends], overrides)).toEqual({
      startTime: "12:00:00",
      endTime: "15:00:00",
    });
    expect(resolveHoursForDate("2026-12-13", [studioWeekends], overrides)).toEqual({
      startTime: "09:00:00",
      endTime: "17:00:00",
    });
  });
});

describe("upcomingOccurrences", () => {
  it("groups each open weekend into one block", () => {
    const blocks = upcomingOccurrences(studioWeekends, "2026-12-07", 3);
    expect(blocks.map((b) => [b.start, b.end])).toEqual([
      ["2026-12-11", "2026-12-13"],
      ["2026-12-25", "2026-12-27"],
      ["2027-01-08", "2027-01-10"],
    ]);
    expect(blocks[0].dates).toEqual(["2026-12-11", "2026-12-12", "2026-12-13"]);
  });

  it("starts mid-block when asked from a Saturday", () => {
    const [first] = upcomingOccurrences(studioWeekends, "2026-12-12", 1);
    expect(first.dates).toEqual(["2026-12-12", "2026-12-13"]);
  });

  it("stops at the end date", () => {
    expect(upcomingOccurrences({ ...studioWeekends, endsOn: "2026-12-31" }, "2026-12-07", 5)).toHaveLength(2);
  });
});

describe("describeSchedules", () => {
  it("writes the footer line", () => {
    expect(describeSchedules([studioWeekends], "2026-12-07")).toBe(
      "Every other weekend, Fri–Sun, 9 AM–5 PM",
    );
  });

  it("joins several schedules and falls back to By appointment", () => {
    const evenings = { ...studioWeekends, daysOfWeek: [2, 4], everyNWeeks: 1, startTime: "17:30", endTime: "20:00" };
    expect(describeSchedules([studioWeekends, evenings], "2026-12-07")).toBe(
      "Every other weekend, Fri–Sun, 9 AM–5 PM; Weekly, Tue, Thu, 5:30 PM–8 PM",
    );
    expect(describeSchedules([], "2026-12-07")).toBe("By appointment");
    expect(describeSchedules([{ ...studioWeekends, endsOn: "2026-12-01" }], "2026-12-07")).toBe(
      "By appointment",
    );
  });

  it("builds schema.org opening hours", () => {
    expect(openingHoursFromSchedules([studioWeekends], "2026-12-07")).toEqual({
      dayOfWeek: ["Friday", "Saturday", "Sunday"],
      opens: "09:00",
      closes: "17:00",
    });
  });
});

describe("parseScheduleInput", () => {
  const valid = {
    name: " Studio weekends ",
    daysOfWeek: [5, 6, 0],
    startTime: "09:00",
    endTime: "17:00",
    everyNWeeks: 2,
    anchorDate: "2026-12-11",
  };

  it("accepts and normalizes a valid schedule", () => {
    const result = parseScheduleInput(valid);
    expect(result).toEqual({
      ok: true,
      schedule: {
        name: "Studio weekends",
        daysOfWeek: [0, 5, 6],
        startTime: "09:00:00",
        endTime: "17:00:00",
        everyNWeeks: 2,
        anchorDate: "2026-12-11",
        startsOn: "2026-12-11",
        endsOn: null,
        active: true,
      },
    });
  });

  it("rejects bad input", () => {
    expect(parseScheduleInput({ ...valid, daysOfWeek: [] }).ok).toBe(false);
    expect(parseScheduleInput({ ...valid, endTime: "08:00" }).ok).toBe(false);
    expect(parseScheduleInput({ ...valid, everyNWeeks: 9 }).ok).toBe(false);
    expect(parseScheduleInput({ ...valid, anchorDate: "2026-12-10" }).ok).toBe(false); // a Thursday
    expect(parseScheduleInput({ ...valid, anchorDate: "2026-02-30" }).ok).toBe(false);
    expect(parseScheduleInput({ ...valid, endsOn: "2026-12-01" }).ok).toBe(false);
    expect(parseScheduleInput({ ...valid, name: "" }).ok).toBe(false);
  });
});

describe("anchor normalization", () => {
  it("moves a mid-stretch first open day back to the stretch's start", async () => {
    const { blockStartOf } = await import("@/lib/schedules");
    expect(blockStartOf("2026-12-12", [5, 6, 0])).toBe("2026-12-11"); // Sat -> Fri
    expect(blockStartOf("2026-12-13", [5, 6, 0])).toBe("2026-12-11"); // Sun -> Fri
    expect(blockStartOf("2026-12-14", [6, 0, 1])).toBe("2026-12-12"); // Mon -> Sat
    expect(blockStartOf("2026-12-08", [2, 4])).toBe("2026-12-08"); // Tue stays
  });

  it("parses a Saturday first open day as that weekend's Friday", () => {
    const result = parseScheduleInput({
      name: "Studio weekends",
      daysOfWeek: [5, 6, 0],
      startTime: "09:00",
      endTime: "17:00",
      everyNWeeks: 2,
      anchorDate: "2026-12-12",
    });
    expect(result.ok && result.schedule.anchorDate).toBe("2026-12-11");
    expect(result.ok && result.schedule.startsOn).toBe("2026-12-11");
  });
});
