import { describe, expect, it } from "vitest";
import { refundAfterFeeCents } from "@/lib/stripe";

describe("refundAfterFeeCents", () => {
  it("subtracts the processing fee", () => {
    expect(refundAfterFeeCents(24000, 726)).toBe(23274);
  });
  it("never goes negative", () => {
    expect(refundAfterFeeCents(100, 300)).toBe(0);
  });
  it("ignores a negative fee", () => {
    expect(refundAfterFeeCents(24000, -5)).toBe(24000);
  });
});
