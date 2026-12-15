import { describe, expect, it } from "vitest";
import { refundAfterFeeCents, refundAmountCents, refundStatusFor } from "@/lib/stripe";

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


describe("refundAmountCents", () => {
  it("handles each mode", () => {
    expect(refundAmountCents({ type: "full" }, 10000, 320)).toBe(10000);
    expect(refundAmountCents({ type: "minus_fee" }, 10000, 320)).toBe(9680);
    expect(refundAmountCents({ type: "custom", cents: 2500 }, 10000, 320)).toBe(2500);
    expect(refundAmountCents({ type: "none" }, 10000, 320)).toBe(0);
  });
  it("never refunds more than what's left", () => {
    expect(refundAmountCents({ type: "full" }, 10000, 320, 4000)).toBe(6000);
    expect(refundAmountCents({ type: "custom", cents: 20000 }, 10000, 320)).toBe(10000);
    expect(refundAmountCents({ type: "custom", cents: -5 }, 10000, 320)).toBe(0);
  });
});

describe("refundStatusFor", () => {
  it("classifies", () => {
    expect(refundStatusFor(10000, 0)).toBe("no_refund");
    expect(refundStatusFor(10000, 9680)).toBe("partial_refund");
    expect(refundStatusFor(10000, 10000)).toBe("refunded");
  });
});
