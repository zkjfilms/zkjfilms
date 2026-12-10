import { describe, expect, it } from "vitest";
import { altTextPrompt, cleanAltText } from "@/lib/altText";

describe("altTextPrompt", () => {
  it("names the category and keeps boudoir non-explicit", () => {
    expect(altTextPrompt("headshots")).toContain("professional headshot");
    expect(altTextPrompt("boudoir")).toMatch(/tasteful and non-explicit/);
    expect(altTextPrompt("music")).toContain("live-performance");
  });
});

describe("cleanAltText", () => {
  it("strips wrapping quotes and extra whitespace", () => {
    expect(cleanAltText('  "Man in a denim jacket\n  laughing by a window."  ')).toBe("Man in a denim jacket laughing by a window.");
    expect(cleanAltText("“Curly quotes too.”")).toBe("Curly quotes too.");
  });
  it("caps at 400 characters and handles empty output", () => {
    expect(cleanAltText("a".repeat(500))).toHaveLength(400);
    expect(cleanAltText("   ")).toBe("");
  });
});
