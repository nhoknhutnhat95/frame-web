import { AppError, ERROR_CODES } from "@/lib/errors";
import type { AssetDocument } from "@/server/db/collections";
import { contentTypeForExtension } from "@/server/http/stream";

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
 *
 * Unless the original is not something a browser plays. Then the fallback is
 * the largest copy the worker has made, and if there is none yet the answer is
 * a refusal with a name — handing HEVC bytes to a `<video>` element produces a
 * silent failure that looks exactly like a broken file.
 */
export function pickRendition(
  asset: Pick<AssetDocument, "renditions" | "originalPlayable">,
  requestedHeight: string | null,
): { storageKey: string; isRendition: boolean } | null {
  const renditions = asset.renditions ?? [];
  const height = Number(requestedHeight);

  if (requestedHeight && Number.isFinite(height)) {
    const match = renditions.find((candidate) => candidate.height === height);
    if (match) return { storageKey: match.storageKey, isRendition: true };
  }

  if (asset.originalPlayable === false) {
    // Largest first is the order the worker records them in, and the best
    // thing to play when nobody asked for a particular size.
    const largest = [...renditions].sort((a, b) => b.height - a.height)[0];
    return largest ? { storageKey: largest.storageKey, isRendition: true } : null;
  }

  return null;
}

/**
 * The file and content type to stream, or the error that says why not.
 *
 * Both stream routes go through this so that the rule about an unplayable
 * original lives in one place. A version whose copies are still being made is
 * not a missing file and not a broken one; it gets its own code so the player
 * can tell the difference.
 */
export function resolveStreamSource(
  asset: Pick<
    AssetDocument,
    "renditions" | "originalPlayable" | "storageKey" | "status" | "safeExtension"
  >,
  requestedHeight: string | null,
): { storageKey: string; contentType: string } {
  if (!asset.storageKey || asset.status !== "ready") {
    throw new AppError(ERROR_CODES.ASSET_NOT_READY, "Nội dung này chưa sẵn sàng để phát", 409);
  }

  const rendition = pickRendition(asset, requestedHeight);

  if (!rendition && asset.originalPlayable === false) {
    throw new AppError(
      ERROR_CODES.RENDITIONS_PENDING,
      "Bản phát được của nội dung này đang được dựng. Hãy thử lại sau một lát.",
      409,
    );
  }

  return {
    storageKey: rendition?.storageKey ?? asset.storageKey,
    // Every rendition is MP4 whatever the master was.
    contentType: rendition ? "video/mp4" : contentTypeForExtension(asset.safeExtension),
  };
}
