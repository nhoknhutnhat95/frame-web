import type { AssetDocument } from "@/server/db/collections";

/**
 * Which file to stream for a requested height.
 *
 * Shared by the authenticated route and the public share route, so a link and a
 * signed-in session never resolve the same request to different bytes.
 *
 * An unknown or missing height falls back to the master rather than failing: a
 * player may hold a list from before a worker finished, or from a version whose
 * encode failed, and playing the original is always right where a smaller copy
 * is not there.
 */
export function pickRendition(
  asset: Pick<AssetDocument, "renditions">,
  requestedHeight: string | null,
): { storageKey: string; isRendition: boolean } | null {
  const height = Number(requestedHeight);
  if (!requestedHeight || !Number.isFinite(height)) return null;

  const match = asset.renditions?.find((candidate) => candidate.height === height);
  return match ? { storageKey: match.storageKey, isRendition: true } : null;
}
