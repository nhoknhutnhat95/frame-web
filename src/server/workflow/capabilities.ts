import type { AssetVersionDocument } from "@/server/db/collections";
import type { VideoContext } from "@/server/permissions/permission-service";
import { mayDecideAtStage } from "@/server/workflow/transition-policy";
import { mayUploadNewVersion } from "@/lib/video-versioning";
import type { WorkflowCapabilitiesDto } from "@/types/workflow-dto";

/**
 * What this viewer may do to this version's review.
 *
 * The review screen draws its buttons from here and the mobile app reads the
 * same answer over the API, so neither can offer an action the server would
 * refuse — or hide one it would have allowed. The rules that are not a plain
 * capability check live here too, next to the capability they qualify.
 */
export function workflowCapabilitiesFor(
  context: VideoContext,
  /** The version being looked at, or null before anything has been uploaded. */
  selected: AssetVersionDocument | null,
  /**
   * The newest version, which is what a new one would be built on.
   *
   * Not the same thing as `selected`: the review screen opens whatever version
   * the link names, and a question about uploading the *next* one is always
   * about the latest, never about the one being read.
   */
  current: AssetVersionDocument | null = selected,
): WorkflowCapabilitiesDto {
  // Against `current`, not the video's own pointer: for a client that is the
  // newest version they have had, and the newest may be one they cannot see —
  // the one they asked changes on is still theirs to comment on (D148).
  const isCurrent = selected != null && current != null && current._id.equals(selected._id);

  return {
    canDecideInternal:
      context.capabilities.has("review.internalDecision") &&
      // The same predicate the server applies. Reading the assignment list
      // directly here meant a video that named nobody hid the buttons from
      // everybody, while the API would have accepted the decision.
      mayDecideAtStage({
        assignedReviewerIds: context.video.internalReviewerIds,
        actorUserId: context.user.id,
        isProjectAdmin: context.isProjectAdmin,
      }),
    canDecideClient:
      context.capabilities.has("review.clientDecision") &&
      mayDecideAtStage({
        assignedReviewerIds: context.video.clientReviewerIds,
        actorUserId: context.user.id,
        isProjectAdmin: context.isProjectAdmin,
      }),
    // Holding the role is not the same as the work being open to a new
    // version. This was a bare capability check while its two neighbours
    // qualified themselves properly — so the field promised at the top of this
    // file, that nothing here offers an action the server would refuse, was
    // true of every answer except this one. Nothing on the web screens read it;
    // the mobile app does.
    canUploadVersion:
      context.capabilities.has("version.upload") &&
      mayUploadNewVersion(current?.workflowStatus ?? null),
    // Either audience: which one a comment is filed under is decided when it
    // is written, and a client reviewer holds only the second.
    canComment:
      context.capabilities.has("comment.internal") || context.capabilities.has("comment.client"),
    canAssignTags: context.capabilities.has("tag.assign"),
    canShare: context.capabilities.has("share.manage"),
    canEditMetadata: context.capabilities.has("video.updateMetadata"),
    // An opinion rather than an edit, so it is a question of its own. The web
    // screens are handed this from the page they are rendered by; the app has
    // no such moment and would otherwise learn it from a refused request.
    canRate: context.capabilities.has("video.rate"),
    canOverride: context.capabilities.has("review.override"),
    canManageMembers: context.capabilities.has("project.members.manage"),
    canManageTags: context.capabilities.has("tag.manage"),
    isClientReviewer: context.isClientReviewerOnly,
    isUploader: selected?.uploadedBy === context.user.id,
    isViewingOldVersion: selected != null && !isCurrent,
  };
}
