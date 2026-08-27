import { ERROR_CODES, notFound } from "@/lib/errors";
import { requireAssetAccess } from "@/server/permissions/access";
import { streamMedia } from "@/server/http/stream";
import { handleRouteError } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: RouteContext<"/api/assets/[assetId]/poster">) {
  try {
    const { assetId } = await ctx.params;
    const { asset } = await requireAssetAccess(assetId, "video.view");

    if (!asset.posterKey) {
      throw notFound(ERROR_CODES.NOT_FOUND, "Nội dung này không có ảnh đại diện");
    }

    return await streamMedia({
      storageKey: asset.posterKey,
      request,
      contentType: "image/jpeg",
      // A poster never changes for a given asset, so a private cache is safe
      // and saves a round trip per card on the dashboard.
      cacheControl: "private, max-age=3600",
    });
  } catch (error) {
    return handleRouteError(error, { action: "asset.poster" });
  }
}
