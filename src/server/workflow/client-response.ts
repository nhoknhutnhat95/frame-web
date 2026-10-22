import "server-only";
import type { ObjectId } from "mongodb";
import { logger } from "@/lib/logger";
import {
  assetsCollection,
  videosCollection,
  type AssetVersionDocument,
} from "@/server/db/collections";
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

/**
 * Tells the team a client added to a version they are already revising (D148).
 *
 * A client keeps the version they asked changes on while a newer one is with
 * the team, and may go on commenting on it. Nothing else would say so: the
 * round's clock stopped at their first answer, and a note left on a version
 * the team has moved past is a note nobody reads. So whoever uploaded the
 * newest version, and whoever made the card, hear of it.
 *
 * Best-effort, like the rest of this file: the comment stands either way.
 */
export async function recordFeedbackWhileRevised(
  assetId: ObjectId,
  clientUserId: string,
  commentId: string,
): Promise<boolean> {
  try {
    const assets = await assetsCollection();
    const version = (await assets.findOne({ _id: assetId })) as AssetVersionDocument | null;
    // Revised, as the client sees it: replaced by a newer version, or reopened.
    if (
      !version ||
      (version.workflowStatus !== "superseded" && version.workflowStatus !== "draft")
    ) {
      return false;
    }

    const videos = await videosCollection();
    const video = await videos.findOne({ _id: version.videoId });
    if (!video) return false;

    const newest = video.currentAssetId
      ? await assets.findOne({ _id: video.currentAssetId }, { projection: { uploadedBy: 1 } })
      : null;

    await notify({
      recipientIds: [newest?.uploadedBy ?? version.uploadedBy, video.createdBy],
      projectId: video.projectId,
      videoId: video._id,
      assetId,
      actorId: clientUserId,
      type: "review.client_comment",
      title: "Khách góp ý thêm",
      body: `Khách vừa góp ý thêm vào v${version.versionNumber} của "${video.title}" trong lúc đội đang sửa.`,
      href: `/videos/${idToString(video._id)}?version=${idToString(assetId)}`,
      dedupeKey: `client-feedback-while-revised:${commentId}`,
    });
    return true;
  } catch (error) {
    logger.error({
      action: "review.client_feedback_while_revised_failed",
      resourceId: idToString(assetId),
      resultCode: error instanceof Error ? error.name : "unknown",
    });
    return false;
  }
}
