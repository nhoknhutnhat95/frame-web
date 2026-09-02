import { requireAssetAccess } from "@/server/permissions/access";
import { streamMedia } from "@/server/http/stream";
import { resolveStreamSource } from "@/server/video/pick-rendition";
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
  // Which file, and when the answer is a refusal because the master is
  // unplayable and its copies are not made yet, is decided in one place shared
  // with the public route, so a guest and a member never get different bytes.
  const source = resolveStreamSource(asset, new URL(request.url).searchParams.get("height"));

  return streamMedia({ storageKey: source.storageKey, request, contentType: source.contentType });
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
