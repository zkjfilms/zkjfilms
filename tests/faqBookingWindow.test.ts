import { describe, expect, it } from "vitest";
import { buildBookingWindowAnswer } from "@/lib/faq";

describe("buildBookingWindowAnswer", () => {
  it("uses the live notice windows", () => {
    const answer = buildBookingWindowAnswer({ min_notice_hours: 24, max_advance_days: 365, cancel_reschedule_notice_hours: 48 });
    expect(answer).toContain("starting 24 hours out and up to a year in advance");
    expect(answer).toContain("up to 48 hours before your session");
    expect(answer).toContain("minus the card processing fee");
  });
  it("phrases other values", () => {
    const answer = buildBookingWindowAnswer({ min_notice_hours: 12, max_advance_days: 90, cancel_reschedule_notice_hours: 72 });
    expect(answer).toContain("starting 12 hours out and up to 3 months in advance");
    expect(answer).toContain("up to 3 days before");
  });
});
