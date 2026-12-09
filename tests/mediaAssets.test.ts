import { describe, expect, it } from "vitest";
import { usageByAsset } from "@/lib/mediaAssets";

describe("usageByAsset", () => {
  it("maps each asset to the labels of the spots using it, incl. as a phone image", () => {
    const usage = usageByAsset([
      { slot: "grid:headshots", asset_id: "a", mobile_asset_id: null },
      { slot: "banner:headshots", asset_id: "b", mobile_asset_id: "a" },
      { slot: "hero:home", asset_id: "a", mobile_asset_id: null },
    ]);
    expect(usage).toEqual({
      a: ["Headshots — gallery", "Headshots — banner (phone)", "Home — top image"],
      b: ["Headshots — banner"],
    });
  });
  it("labels unknown slots by key", () => {
    expect(usageByAsset([{ slot: "old:thing", asset_id: "z", mobile_asset_id: null }])).toEqual({ z: ["old:thing"] });
  });
});
