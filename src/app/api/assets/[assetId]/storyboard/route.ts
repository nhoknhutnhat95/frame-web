import { ERROR_CODES, notFound } from "@/lib/errors";
import { requireAssetAccess } from "@/server/permissions/access";
import { streamMedia } from "@/server/http/stream";
import { handleRouteError } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The sprite sheet the scrubber previews frames from. */
export async function GET(request: Request, ctx: RouteContext<"/api/assets/[assetId]/storyboard">) {
  try {
    const { assetId } = await ctx.params;
    const { asset } = await requireAssetAccess(assetId, "video.view");

    if (!asset.storyboardKey) {
      throw notFound(ERROR_CODES.NOT_FOUND, "Bản này không có ảnh xem trước để tua");
    }

    return await streamMedia({
      storageKey: asset.storyboardKey,
      request,
      contentType: "image/jpeg",
      // Fixed for the life of the version, and fetched the moment somebody
      // touches the timeline, so it is worth keeping out of the way.
      cacheControl: "private, max-age=3600",
    });
  } catch (error) {
    return handleRouteError(error, { action: "asset.storyboard" });
  }
}
