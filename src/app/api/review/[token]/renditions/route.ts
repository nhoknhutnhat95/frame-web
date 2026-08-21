import { shareTokenSchema } from "@/schemas/share-link";
import { resolvePublicReviewAccess } from "@/server/share/share-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The same question through a share link.
 *
 * A guest watching one of these sees the same quality picker, so they need the
 * same answer — without it their menu would spin until they reloaded, which is
 * the bug this pair of routes exists to remove.
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/review/[token]/renditions">,
) {
  try {
    const { token } = await ctx.params;
    const { asset } = await resolvePublicReviewAccess(shareTokenSchema.parse(token));

    return jsonOk({
      renditionStatus: asset.renditionStatus ?? "done",
      heights: (asset.renditions ?? []).map((rendition) => rendition.height),
    });
  } catch (error) {
    return handleRouteError(error, { action: "review.renditions" });
  }
}
