import { ERROR_CODES, AppError } from "@/lib/errors";
import { requireAssetAccess } from "@/server/permissions/access";
import { contentTypeForExtension, streamMedia } from "@/server/http/stream";
import { handleRouteError } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Authenticated video stream with HTTP Range support. */
async function handle(request: Request, assetId: string) {
  const { asset } = await requireAssetAccess(assetId, "asset.view");

  if (!asset.storageKey || asset.status !== "ready") {
    throw new AppError(ERROR_CODES.ASSET_NOT_READY, "This video is not ready to play yet", 409);
  }

  return streamMedia({
    storageKey: asset.storageKey,
    request,
    contentType: contentTypeForExtension(asset.safeExtension),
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
