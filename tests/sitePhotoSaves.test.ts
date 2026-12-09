import { describe, expect, it } from "vitest";
import { validateFixedSave, validateGridSave } from "@/lib/sitePhotoSaves";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";

describe("validateGridSave", () => {
  it("accepts a grid slot and unique uuids", () => {
    expect(validateGridSave({ slot: "grid:music", assetIds: [U1, U2] })).toEqual({ ok: true, slot: "grid:music", assetIds: [U1, U2] });
  });
  it("accepts an empty grid", () => {
    expect(validateGridSave({ slot: "grid:music", assetIds: [] }).ok).toBe(true);
  });
  it("rejects fixed slots, duplicates, bad ids", () => {
    expect(validateGridSave({ slot: "hero:home", assetIds: [U1] }).ok).toBe(false);
    expect(validateGridSave({ slot: "grid:music", assetIds: [U1, U1] }).ok).toBe(false);
    expect(validateGridSave({ slot: "grid:music", assetIds: ["x"] }).ok).toBe(false);
    expect(validateGridSave(null).ok).toBe(false);
  });
});

describe("validateFixedSave", () => {
  it("accepts and clamps focal", () => {
    expect(validateFixedSave({ slot: "hero:home", assetId: U1, focalX: 140, focalY: 12.4, mobileAssetId: null })).toEqual({
      ok: true, slot: "hero:home", assetId: U1, focalX: 100, focalY: 12, mobileAssetId: null,
    });
  });
  it("rejects grid slots, a missing asset, and a bad mobile id", () => {
    expect(validateFixedSave({ slot: "grid:music", assetId: U1 }).ok).toBe(false);
    expect(validateFixedSave({ slot: "hero:home" }).ok).toBe(false);
    expect(validateFixedSave({ slot: "hero:home", assetId: U1, mobileAssetId: "x" }).ok).toBe(false);
  });
});
