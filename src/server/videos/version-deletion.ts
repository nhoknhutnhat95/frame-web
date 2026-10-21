import "server-only";
import { conflict, ERROR_CODES } from "@/lib/errors";
import {
  assetsCollection,
  reviewDecisionsCollection,
  videosCollection,
  type AssetVersionDocument,
  type VideoDocument,
  type VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { REVIEW_TIMEOUT_HOURS } from "@/lib/review-window";
import { listVersions } from "@/server/videos/version-service";
import { cancelRequest } from "@/server/workflow/review-request-service";
import { logger } from "@/lib/logger";

/**
 * Taking a version back off a card.
 *
 * Uploading is not undoable by uploading again — that only adds another
 * version. This is the undo: the newest version comes off, the card drops back
 * to the one below it, and everything written about the versions underneath
 * stays exactly where it was. Deleting the card is a different act, and it is
 * only what happens when there is nothing underneath.
 */

/**
 * The status a version had before a newer one buried it.
 *
 * `promoteToCurrentVersion` overwrites it with `superseded`, so the original is
 * not on the version any more. It is still recoverable: a decision record is
 * immutable and already says what a reviewer concluded about this exact
 * version, so the status is read back from the decisions rather than kept a
 * second time on the version — where it would be one more copy to hold in step,
 * and one more thing to be wrong on every row written before it existed.
 *
 * A version nobody decided on was never reviewed. Uploading sent it to the
 * internal reviewers (D143), and that is where it goes back to: restored as a
 * draft it would be stuck, because a draft is no longer sent on by hand. Only
 * one that was never sent at all — its processing failed — is a draft.
 */
export async function statusBeforeSupersede(
  version: AssetVersionDocument,
): Promise<VideoVersionWorkflowStatus> {
  // Only `superseded` was ever written over something. An approval is a fact
  // about the version and survives a newer upload untouched.
  if (version.workflowStatus !== "superseded") return version.workflowStatus;

  const decisions = await reviewDecisionsCollection();
  const [newest] = await decisions
    .find({ assetId: version._id })
    .sort({ _id: -1 })
    .limit(1)
    .toArray();

  if (!newest) return version.internalSubmittedAt ? "pending_internal_review" : "draft";
  if (newest.decision === "changes_requested") {
    return newest.stage === "client" ? "client_changes_requested" : "internal_changes_requested";
  }

  // Approved and auto-approved never reach here — an approved version is not
  // superseded — and an admin override reopens to draft, which is where this
  // lands anyway.
  return "draft";
}

export interface VersionDeletion {
  /** The version that went. */
  removed: AssetVersionDocument;
  /** The one the card fell back to, with the status it has again. */
  current: AssetVersionDocument;
}

/**
 * Removes the newest version and puts the card back on the previous one.
 *
 * Only the newest, and for the same reason only the newest may be revised: the
 * versions below it are what later ones were built on and what the resolutions
 * point at, so pulling one out of the middle would break the trail rather than
 * shorten it.
 *
 * The file is left on disk for `reconcile:storage`, as a deleted card's files
 * are — the database is consistent the moment the row is marked, and a failed
 * unlink must not leave a version half-removed.
 */
export async function deleteNewestVersion(
  video: VideoDocument,
  actorId: string,
  expectedVersionId?: string,
): Promise<VersionDeletion> {
  const assets = await assetsCollection();
  const videos = await videosCollection();

  const [newest, previous] = await listVersions(video._id);

  if (!newest) {
    throw conflict(ERROR_CODES.CONFLICT, "Nội dung này không có phiên bản nào để xoá");
  }
  if (!previous) {
    throw conflict(ERROR_CODES.CONFLICT, "Đây là phiên bản duy nhất. Xoá nó là xoá cả nội dung.");
  }
  // Somebody uploaded while this page was open. Deleting what they just added,
  // when the reader meant the version they were looking at, is the one mistake
  // this whole function exists to prevent.
  if (expectedVersionId && expectedVersionId !== idToString(newest._id)) {
    throw conflict(
      ERROR_CODES.CONFLICT,
      `Nội dung này giờ đang ở v${newest.versionNumber}. Tải lại trang trước khi xoá.`,
    );
  }

  const now = new Date();
  const removal = await assets.updateOne(
    { _id: newest._id, status: { $ne: "deleted" } },
    { $set: { status: "deleted", deletedAt: now, updatedAt: now } },
  );
  // Two deletes at once: the loser is told rather than left believing it did
  // something, because the card it would report on is not the one it saw.
  if (removal.modifiedCount === 0) {
    throw conflict(ERROR_CODES.CONFLICT, "Phiên bản đó đã bị xoá rồi");
  }

  // A version in front of a client takes its request with it. Left pending, it
  // would keep counting down towards an auto-approval of a file that is gone.
  if (newest.activeClientReviewRequestId) {
    await cancelRequest(
      newest.activeClientReviewRequestId,
      actorId,
      `Đã xoá v${newest.versionNumber}`,
    );
  }

  await videos.updateOne(
    { _id: video._id },
    { $set: { currentAssetId: previous._id, updatedAt: now } },
  );

  const restored = await statusBeforeSupersede(previous);
  // Back in front of the internal reviewers with three days from now, not
  // what was left of its first three. That clock kept running while the
  // deleted version stood in its place, and if it had run out the worker would
  // pass the version to the client the moment it came back.
  const clock =
    restored === "pending_internal_review"
      ? { internalSubmittedAt: now, internalTimeoutHours: REVIEW_TIMEOUT_HOURS }
      : {};
  await assets.updateOne(
    { _id: previous._id },
    {
      $set: { workflowStatus: restored, ...clock, updatedAt: now },
      // A status change, so the revision moves with it: the conditional
      // updates in the workflow match on it to stop two writers colliding.
      $inc: { workflowRevision: 1 },
    },
  );

  logger.info({
    action: "version.delete",
    resourceId: idToString(newest._id),
    userId: actorId,
    versionNumber: newest.versionNumber,
    fellBackTo: previous.versionNumber,
  });

  return { removed: newest, current: { ...previous, workflowStatus: restored, ...clock } };
}
