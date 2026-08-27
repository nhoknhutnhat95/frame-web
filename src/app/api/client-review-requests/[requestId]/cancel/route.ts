import { cancelRequestSchema } from "@/schemas/workflow";
import {
  assertCan,
  requireProjectContext,
  toObjectId,
} from "@/server/permissions/permission-service";
import { cancelRequest, getRequest } from "@/server/workflow/review-request-service";
import { recordActivity } from "@/server/activity/activity-service";
import { findVideo } from "@/server/videos/video-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cancels an in-flight client review request.
 *
 * Reserved for admins and always requires a reason, because cancelling stops a
 * deadline the client has already been told about.
 */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/client-review-requests/[requestId]/cancel">,
) {
  try {
    const { requestId } = await ctx.params;
    const input = cancelRequestSchema.parse(await readJsonBody(request));

    const reviewRequest = await getRequest(toObjectId(requestId, "request id"));
    const context = await requireProjectContext(reviewRequest.projectId);
    assertCan(context, "review.reissueRequest");

    const cancelled = await cancelRequest(reviewRequest._id, context.user.id, input.reason);
    const video = await findVideo(reviewRequest.videoId);

    await recordActivity({
      projectId: context.project._id,
      videoId: reviewRequest.videoId,
      assetId: reviewRequest.assetId,
      actor: { type: "user", userId: context.user.id },
      action: "review.request_cancelled",
      entityType: "review",
      entityId: idToString(reviewRequest._id),
      summary: `Cancelled the client review of "${video?.title ?? "an asset"}" (request ${reviewRequest.requestNumber})`,
      metadata: { reason: input.reason },
      clientVisible: true,
    });

    return jsonOk({ cancelled });
  } catch (error) {
    return handleRouteError(error, { action: "review.request.cancel" });
  }
}
