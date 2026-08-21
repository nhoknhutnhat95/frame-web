import { ERROR_CODES, AppError } from "@/lib/errors";
import { requireAssetAccess } from "@/server/permissions/access";
import { contentTypeForExtension, streamMedia } from "@/server/http/stream";
import { pickRendition } from "@/server/video/pick-rendition";
import { handleRouteError } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Authenticated video stream with HTTP Range support.
 *
 * `?height=720` asks for a transcoded copy. An unknown or not-yet-encoded
 * height falls back to the original rather than failing: the player may hold a
 * list from before a worker finished, or from a version whose encode failed,
 * and playing the master is always right where a smaller copy is missing.
 */
async function handle(request: Request, assetId: string) {
  const { asset } = await requireAssetAccess(assetId, "video.view");

  if (!asset.storageKey || asset.status !== "ready") {
    throw new AppError(ERROR_CODES.ASSET_NOT_READY, "This video is not ready to play yet", 409);
  }

  const rendition = pickRendition(asset, new URL(request.url).searchParams.get("height"));

  return streamMedia({
    storageKey: rendition?.storageKey ?? asset.storageKey,
    request,
    // Every rendition is MP4 whatever the master was.
    contentType: rendition ? "video/mp4" : contentTypeForExtension(asset.safeExtension),
  });
}

export async function GET(request: Request, ctx: RouteContext<"/api/assets/[assetId]/stream">) {
  try {
    const { assetId } = await ctx.params;
    return await handle(request, assetId);
  } catch (error) {
    return handleRouteError(error, { action: "asset.stream" });
  }
}

export async function HEAD(request: Request, ctx: RouteContext<"/api/assets/[assetId]/stream">) {
  try {
    const { assetId } = await ctx.params;
    return await handle(request, assetId);
  } catch (error) {
    return handleRouteError(error, { action: "asset.stream.head" });
  }
}
