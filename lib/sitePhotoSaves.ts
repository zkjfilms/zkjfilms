// Request validation for the site photos editor saves (pure).
import { clampFocal } from "@/lib/mediaLibrary";
import { isUuid } from "@/lib/relations";
import { isFixedSlot, isGridSlot, type FixedSlotKey, type GridSlotKey } from "@/lib/siteSlots";

const MAX_GRID = 500;

export function validateGridSave(
  body: unknown,
): { ok: true; slot: GridSlotKey; assetIds: string[] } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.slot !== "string" || !isGridSlot(b.slot)) return { ok: false, error: "Unknown grid." };
  const ids = b.assetIds;
  if (!Array.isArray(ids) || ids.length > MAX_GRID || !ids.every((id) => typeof id === "string" && isUuid(id))) {
    return { ok: false, error: "Invalid photo list." };
  }
  if (new Set(ids).size !== ids.length) return { ok: false, error: "A photo is listed twice." };
  return { ok: true, slot: b.slot, assetIds: ids as string[] };
}

export function validateFixedSave(
  body: unknown,
):
  | { ok: true; slot: FixedSlotKey; assetId: string; focalX: number; focalY: number; mobileAssetId: string | null }
  | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.slot !== "string" || !isFixedSlot(b.slot)) return { ok: false, error: "Unknown spot." };
  if (typeof b.assetId !== "string" || !isUuid(b.assetId)) return { ok: false, error: "Choose a photo." };
  const mobile = b.mobileAssetId ?? null;
  if (mobile !== null && (typeof mobile !== "string" || !isUuid(mobile))) return { ok: false, error: "Invalid phone image." };
  return {
    ok: true,
    slot: b.slot,
    assetId: b.assetId,
    focalX: clampFocal(b.focalX),
    focalY: clampFocal(b.focalY),
    mobileAssetId: mobile as string | null,
  };
}
