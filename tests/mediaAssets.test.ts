import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidateAssetPages, usageByAsset } from "@/lib/mediaAssets";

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

describe("revalidateAssetPages", () => {
  it("never throws when looking up placements fails (the edit is already saved)", async () => {
    const failing = {
      from: () => ({
        select: () => ({
          or: () => Promise.resolve({ data: null, error: new Error("db down") }),
          in: () => Promise.resolve({ data: null, error: new Error("db down") }),
        }),
      }),
    } as unknown as SupabaseClient;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(revalidateAssetPages(failing, ["11111111-1111-1111-1111-111111111111"])).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
