import { describe, expect, it } from "vitest";
import { capitalizeName, namesMatch } from "@/lib/names";

describe("capitalizeName", () => {
  it("capitalizes the first letter of each word", () => {
    expect(capitalizeName("jane ann doe")).toBe("Jane Ann Doe");
  });
  it("handles hyphens and apostrophes", () => {
    expect(capitalizeName("mary-jane o'brien")).toBe("Mary-Jane O'Brien");
    expect(capitalizeName("d’angelo")).toBe("D’Angelo");
  });
  it("keeps capitals the user typed", () => {
    expect(capitalizeName("ronald McDonald")).toBe("Ronald McDonald");
    expect(capitalizeName("DeAndre JONES")).toBe("DeAndre JONES");
  });
  it("handles accented letters", () => {
    expect(capitalizeName("élodie martínez")).toBe("Élodie Martínez");
  });
  it("trims and collapses spaces", () => {
    expect(capitalizeName("  jane   doe ")).toBe("Jane Doe");
  });
  it("leaves an empty name empty", () => {
    expect(capitalizeName("   ")).toBe("");
  });
});

describe("namesMatch", () => {
  it("ignores case and extra spaces", () => {
    expect(namesMatch("  jane   DOE ", "Jane Doe")).toBe(true);
  });
  it("rejects partial or empty matches", () => {
    expect(namesMatch("Jane", "Jane Doe")).toBe(false);
    expect(namesMatch("", "")).toBe(false);
    expect(namesMatch("   ", "Jane Doe")).toBe(false);
  });
});
