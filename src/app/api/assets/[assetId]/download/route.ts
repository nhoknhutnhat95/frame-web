import { ERROR_CODES, AppError } from "@/lib/errors";
import { requireAssetAccess } from "@/server/permissions/access";
import { contentTypeForExtension, streamMedia } from "@/server/http/stream";
import { handleRouteError } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The same bytes as the stream, offered as a file to save.
 *
 * Deliberately the same access check: a version somebody may not watch is one
 * they may not download either, and a client reviewer only ever reaches what
 * reached the client stage.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/assets/[assetId]/download">) {
  try {
    const { assetId } = await ctx.params;
    const { asset } = await requireAssetAccess(assetId, "video.view");

    if (!asset.storageKey || asset.status !== "ready") {
      throw new AppError(
        ERROR_CODES.ASSET_NOT_READY,
        "This video is still being processed and cannot be downloaded yet",
        409,
      );
    }

    // The name the person recognises, with the extension the file really is.
    const base = (asset.displayName || asset.originalName || "video").replace(/\.[^.]+$/, "");

    return streamMedia({
      storageKey: asset.storageKey,
      request,
      contentType: contentTypeForExtension(asset.safeExtension),
      downloadAs: `${base}.${asset.safeExtension}`,
    });
  } catch (error) {
    return handleRouteError(error, { action: "asset.download" });
  }
}
