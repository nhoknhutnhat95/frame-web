import { requireVideoContext } from "@/server/permissions/permission-service";
import { getVersion } from "@/server/videos/version-service";
import { scriptSourceFor } from "@/server/script/script-view";
import { ERROR_CODES, notFound } from "@/lib/errors";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The script this asset was made from.
 *
 * The web review page resolves this while it renders, so it never needed a
 * route. The app has no such moment — it decides whether to draw the way in
 * before it calls anything — and the answer is the same one either way, from
 * the same function, so neither client can drift from the other about which
 * script a cut belongs to.
 *
 * 404 rather than an empty body when there is none: a script has no script of
 * its own, and neither has anything that never came from one.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/videos/[videoId]/script">) {
  try {
    const { videoId } = await ctx.params;
    const context = await requireVideoContext(videoId, "video.view");

    const current = context.video.currentAssetId
      ? await getVersion(context.video.currentAssetId)
      : null;

    const script = await scriptSourceFor(context.video, current, {
      clientOnly: context.isClientReviewerOnly,
    });
    if (!script) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Nội dung này không có kịch bản");

    return jsonOk(script);
  } catch (error) {
    return handleRouteError(error, { action: "video.script" });
  }
}
