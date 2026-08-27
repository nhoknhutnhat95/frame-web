import "server-only";
import { ObjectId } from "mongodb";
import { ERROR_CODES, forbidden, notFound } from "@/lib/errors";
import {
  videosCollection,
  type AssetVersionDocument,
  type VideoDocument,
} from "@/server/db/collections";
import {
  hideBehindNotFound,
  requireProjectContext,
  type ProjectContext,
} from "@/server/permissions/permission-service";
import { getVersion } from "@/server/videos/version-service";
import { isClientVisibleStatus, mayDecideAtStage } from "@/server/workflow/transition-policy";

/**
 * Loads a version together with the permission context for its project.
 *
 * This is where the client-privacy rule is enforced for a single version: a
 * client-only member may not open a draft or an internally reviewed version,
 * and the refusal is a 404 so its existence is not disclosed.
 */

export interface VersionAccess extends ProjectContext {
  video: VideoDocument;
  version: AssetVersionDocument;
}

export async function requireVersionAccess(assetId: string | ObjectId): Promise<VersionAccess> {
  const id = typeof assetId === "string" ? new ObjectId(assetId) : assetId;
  const version = await getVersion(id);

  const videos = await videosCollection();
  const video = await videos.findOne({
    _id: version.videoId,
    lifecycleStatus: { $ne: "deleted" },
  });
  if (!video) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

  const context = await hideBehindNotFound(
    () => requireProjectContext(video.projectId),
    ERROR_CODES.ASSET_NOT_FOUND,
    "Không tìm thấy nội dung",
  );

  // A client reviewer may only reach versions that got past internal review.
  if (context.isClientReviewerOnly && !isClientVisibleStatus(version.workflowStatus)) {
    throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");
  }

  return { ...context, video, version };
}

/** Additionally requires the actor to be a named reviewer for the stage. */
export function assertAssignedReviewer(access: VersionAccess, stage: "internal" | "client"): void {
  const assigned =
    stage === "internal" ? access.video.internalReviewerIds : access.video.clientReviewerIds;

  // The same predicate the policy and the review screen use. This guard used to
  // carry its own copy without the rule that an unassigned stage is open to
  // anyone holding the role, so it refused decisions the policy behind it would
  // have allowed — and refused them after the screen had offered the button.
  if (
    !mayDecideAtStage({
      assignedReviewerIds: assigned,
      actorUserId: access.user.id,
      isProjectAdmin: access.isProjectAdmin,
    })
  ) {
    throw forbidden(
      stage === "internal"
        ? "Bạn không phải người duyệt nội bộ của nội dung này"
        : "Bạn không phải khách duyệt của nội dung này",
    );
  }
}
