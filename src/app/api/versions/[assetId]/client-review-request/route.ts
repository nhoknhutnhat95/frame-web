import { requireVersionAccess } from "@/server/workflow/version-access";
import {
  getActiveRequest,
  serializeReviewRequest,
} from "@/server/workflow/review-request-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The live client review request, including the server-computed countdown. */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/versions/[assetId]/client-review-request">,
) {
  try {
    const { assetId } = await ctx.params;
    const access = await requireVersionAccess(assetId);

    const request = await getActiveRequest(access.version._id);
    return jsonOk({ request: request ? serializeReviewRequest(request) : null });
  } catch (error) {
    return handleRouteError(error, { action: "review.request.get" });
  }
}
