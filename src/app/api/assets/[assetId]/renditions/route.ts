import { requireAssetAccess } from "@/server/permissions/access";
import { handleRouteError, jsonOk } from "@/server/http/respond";
import { reportedRenditionStatus } from "@/server/video/rendition-claim";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Just enough to answer "have the smaller copies arrived yet".
 *
 * A page open while a worker is encoding polls this rather than re-rendering
 * the route every few seconds, and re-renders once when the answer changes.
 *
 * Deliberately not a stream. There are no change streams to hang one on — the
 * database is a standalone, not a replica set — so an SSE endpoint would poll
 * exactly this on the server instead, and hold a connection open per viewer to
 * deliver one message. The reply here is small and the window is short.
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/assets/[assetId]/renditions">,
) {
  try {
    const { assetId } = await ctx.params;
    const { asset } = await requireAssetAccess(assetId, "video.view");

    return jsonOk({
      // The same reading the page was rendered with, or the two would disagree
      // about a claim nobody is renewing and the page would refresh for ever.
      renditionStatus: reportedRenditionStatus(asset),
      heights: (asset.renditions ?? []).map((rendition) => rendition.height),
    });
  } catch (error) {
    return handleRouteError(error, { action: "asset.renditions" });
  }
}
