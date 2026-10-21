import "server-only";
import type { ObjectId } from "mongodb";
import { logger } from "@/lib/logger";
import { videosCollection } from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { recordActivity } from "@/server/activity/activity-service";
import { notify } from "@/server/notifications/notification-service";
import { getActiveRequest, markClientResponded } from "@/server/workflow/review-request-service";
import { reviewersToNotify } from "@/server/workflow/stage-recipients";

/**
 * Records that the client engaged with a review, which stops auto-approval.
 *
 * The state change is a conditional update on the request, so if the deadline
 * worker has already claimed it this is a no-op and the auto-approval stands —
 * exactly one of the two wins, and it is whichever landed first.
 *
 * A failure here must not roll back the comment the client just wrote, so
 * everything is best-effort and logged.
 */
export async function recordClientResponse(
  assetId: ObjectId,
  clientUserId: string,
): Promise<boolean> {
  try {
    const request = await getActiveRequest(assetId);
    if (!request || request.status !== "pending") return false;

    const videos = await videosCollection();
    const video = await videos.findOne({ _id: request.videoId });
    if (!video) return false;

    // Assignment, not role, decides whose comment counts. Someone holding the
    // client role on the project but not named on this video is a bystander;
    // letting them stop the clock would hand any client-side account the power
    // to stall every review in the project.
    if (!video.clientReviewerIds.includes(clientUserId)) return false;

    const responded = await markClientResponded(request._id, new Date());
    if (!responded) return false;

    await recordActivity({
      projectId: request.projectId,
      videoId: request.videoId,
      assetId: request.assetId,
      actor: { type: "user", userId: clientUserId },
      action: "review.client_first_response",
      entityType: "review",
      entityId: idToString(request._id),
      summary: `Khách đã trả lời về "${video.title}", nên việc tự động duyệt tạm dừng`,
      metadata: { timeoutHours: request.timeoutHours },
      dedupeKey: `client-response:${idToString(request._id)}`,
      clientVisible: true,
    });

    await notify({
      recipientIds: [
        ...(await reviewersToNotify(
          request.projectId,
          video.internalReviewerIds,
          "review.internalDecision",
        )),
        video.createdBy,
      ],
      projectId: request.projectId,
      videoId: request.videoId,
      assetId: request.assetId,
      actorId: clientUserId,
      type: "review.client_comment",
      title: "Khách đã góp ý",
      body: `Khách vừa bình luận về "${video.title}". Việc tự động duyệt tạm dừng cho tới khi họ quyết.`,
      href: `/videos/${idToString(video._id)}?version=${idToString(request.assetId)}`,
      dedupeKey: `client-response:${idToString(request._id)}`,
    });

    return true;
  } catch (error) {
    logger.error({
      action: "review.client_response_failed",
      resourceId: idToString(assetId),
      resultCode: error instanceof Error ? error.name : "unknown",
    });
    return false;
  }
}
