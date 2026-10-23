import "server-only";
import { ObjectId } from "mongodb";
import { conflict, ERROR_CODES, notFound, validationFailed } from "@/lib/errors";
import {
  assetsCollection,
  feedbackResolutionsCollection,
  videosCollection,
  type AssetDocument,
  type AssetVersionDocument,
  type FeedbackResolutionValue,
  type VideoDocument,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { versionRefusalReason } from "@/lib/video-versioning";
import { mediaKindOf, type MediaKind } from "@/lib/media-kind";
import { hasReachedClient } from "@/server/workflow/transition-policy";

/**
 * Version records.
 *
 * A version is an `assets` row with the Phase 2 fields attached. Its file,
 * checksum, number and uploader are immutable once created: feedback produces a
 * *new* version rather than overwriting an existing one, which is what keeps
 * comments and approvals attached to the thing the reviewer actually saw.
 */

export function assertIsVersion(asset: AssetDocument): AssetVersionDocument {
  const version = asset as Partial<AssetVersionDocument>;
  if (!version.videoId || typeof version.versionNumber !== "number") {
    throw conflict(
      ERROR_CODES.CONFLICT,
      "Tệp này chưa được gắn với nội dung nào. Hãy chạy migration Phase 2.",
    );
  }
  return asset as AssetVersionDocument;
}

/**
 * The newest version on this card, or null if it has none yet.
 *
 * A card holds one kind of asset and one line of versions of it. This used to
 * take a kind, because several lines shared a card — which is what made two
 * versions on the same card both v1, and needed the kind spelled out in every
 * list that crossed them.
 */
export async function latestVersionOn(videoId: ObjectId): Promise<AssetVersionDocument | null> {
  const assets = await assetsCollection();
  const rows = (await assets
    .find({ videoId, status: { $ne: "deleted" } })
    .sort({ _id: -1 })
    .limit(1)
    .toArray()) as AssetVersionDocument[];
  return rows[0] ?? null;
}

/** What kind of asset this card is, or null before its first upload. */
export async function kindOfCard(videoId: ObjectId): Promise<MediaKind | null> {
  const newest = await latestVersionOn(videoId);
  return newest ? mediaKindOf(newest) : null;
}

/**
 * The next version number on this card.
 *
 * The highest number ever reached, not how many survive. Deleted versions are
 * counted for exactly that reason: v2 was announced, discussed and reviewed
 * under that name, and handing the name to a different file later would make
 * every record of the first one ambiguous. Deleting v2 leaves a gap, and a gap
 * is the honest shape of what happened.
 */
export async function allocateVersionNumber(videoId: ObjectId): Promise<number> {
  const assets = await assetsCollection();
  const rows = (await assets
    .find({ videoId }, { projection: { versionNumber: 1 } })
    .toArray()) as AssetVersionDocument[];

  const highest = rows.reduce((top, row) => Math.max(top, row.versionNumber ?? 0), 0);

  // The card's own counter still moves: the review queue and the activity feed
  // order by it.
  const videos = await videosCollection();
  const updated = await videos.findOneAndUpdate(
    { _id: videoId },
    { $inc: { latestVersionNumber: 1 }, $set: { updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

  return highest + 1;
}

export interface AttachVersionInput {
  assetId: ObjectId;
  video: VideoDocument;
  versionNumber: number;
  basedOnAssetId: ObjectId | null;
  changeSummary: string;
}

/** Writes the version fields onto a freshly uploaded asset. */
export async function attachVersionFields(input: AttachVersionInput): Promise<void> {
  const assets = await assetsCollection();
  await assets.updateOne(
    { _id: input.assetId },
    {
      $set: {
        videoId: input.video._id,
        versionNumber: input.versionNumber,
        basedOnAssetId: input.basedOnAssetId,
        changeSummary: input.changeSummary,
        workflowStatus: "draft" as const,
        workflowRevision: 0,
        internalSubmittedAt: null,
        internalTimeoutHours: null,
        internalApprovedAt: null,
        internalApprovedBy: null,
        clientSubmittedAt: null,
        clientApprovedAt: null,
        clientApprovedBy: null,
        activeClientReviewRequestId: null,
        updatedAt: new Date(),
      },
    },
  );
}

/** Points the video at its newest version and supersedes the previous one. */
export async function promoteToCurrentVersion(
  video: VideoDocument,
  newAssetId: ObjectId,
  previousAssetId: ObjectId | null,
): Promise<void> {
  const videos = await videosCollection();
  const assets = await assetsCollection();

  await videos.updateOne(
    { _id: video._id },
    { $set: { currentAssetId: newAssetId, updatedAt: new Date() } },
  );

  // The previous version stays readable, but it is no longer the live one.
  if (previousAssetId && !previousAssetId.equals(newAssetId)) {
    await assets.updateOne(
      {
        _id: previousAssetId,
        // An approved version keeps its status: the approval is a fact about it.
        workflowStatus: { $nin: ["approved", "superseded", "archived"] },
      },
      { $set: { workflowStatus: "superseded", updatedAt: new Date() } },
    );
  }
}

/**
 * Every version on the card, newest first.
 *
 * Ordered by when it was made, not by its number. Numbers run per kind now, so
 * the script's v1 and the cut's v1 are equal and sorting by them left the order
 * to chance — which showed the script as the newest thing on a card whose cut
 * had just been uploaded.
 */
export async function listVersions(videoId: ObjectId): Promise<AssetVersionDocument[]> {
  const assets = await assetsCollection();
  const documents = await assets
    .find({ videoId, status: { $ne: "deleted" } })
    .sort({ _id: -1 })
    .limit(200)
    .toArray();
  return documents as AssetVersionDocument[];
}

/**
 * The versions taken off this card, newest first (D152).
 *
 * For the history alone: v1 then v3 reads as a mistake, while v2 marked as
 * deleted is what happened. Only a number and a time are shown of one — its
 * file and everything on it stay out of reach. A client is told of one only if
 * it had reached them: a version they never had stays unknown to them, deleted
 * or not, as every version the team kept to itself does.
 */
export async function listDeletedVersions(
  videoId: ObjectId,
  options: { clientOnly: boolean },
): Promise<AssetVersionDocument[]> {
  const assets = await assetsCollection();
  const rows = (await assets
    .find({ videoId, status: "deleted" })
    .sort({ _id: -1 })
    .limit(200)
    .toArray()) as AssetVersionDocument[];
  return options.clientOnly ? rows.filter(hasReachedClient) : rows;
}

export async function getVersion(assetId: ObjectId): Promise<AssetVersionDocument> {
  const assets = await assetsCollection();
  const asset = await assets.findOne({ _id: assetId, status: { $ne: "deleted" } });
  if (!asset) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy phiên bản");
  return assertIsVersion(asset);
}

/**
 * Guards new-version creation.
 *
 * Only the newest version may be built on, and only from a state that calls for
 * rework — you cannot fork a version that is currently sitting in someone's
 * review queue.
 */
export async function assertCanCreateVersionFrom(
  video: VideoDocument,
  basedOn: AssetVersionDocument,
): Promise<void> {
  if (!basedOn.videoId.equals(video._id)) {
    throw validationFailed("Phiên bản đó thuộc về một nội dung khác");
  }

  // Only the newest may be built on.
  const newest = await latestVersionOn(video._id);
  if (newest && !newest._id.equals(basedOn._id)) {
    throw conflict(
      ERROR_CODES.CONFLICT,
      `Chỉ bản mới nhất mới sửa được. Thẻ này đang ở v${newest.versionNumber}.`,
    );
  }

  // Everything about *status* comes from `video-versioning`, which the upload
  // dialog and the card menu read as well. This function used to carry its own
  // three branches saying the same things in different words — the locked case
  // told you to "wait for a decision" here and "wait for their decision, or ask
  // an admin to cancel the request" on screen. Two answers to one question is
  // how a refusal stops matching the thing that offered the action.
  const refusal = versionRefusalReason(basedOn.workflowStatus);
  if (refusal) throw conflict(ERROR_CODES.CONFLICT, refusal);
}

/* --- Feedback resolution ------------------------------------------------- */

export interface RecordFeedbackResolutionInput {
  video: VideoDocument;
  sourceAssetId: ObjectId;
  targetAssetId: ObjectId;
  sourceCommentId: ObjectId;
  resolution: FeedbackResolutionValue;
  note: string | null;
  userId: string;
}

/**
 * Marks a comment from a previous version as addressed on the new one.
 *
 * The original comment is never modified: the link is a separate record, so the
 * reviewer's words stay exactly as they wrote them.
 */
export async function recordFeedbackResolution(
  input: RecordFeedbackResolutionInput,
): Promise<void> {
  const resolutions = await feedbackResolutionsCollection();
  const now = new Date();

  await resolutions.updateOne(
    { targetAssetId: input.targetAssetId, sourceCommentId: input.sourceCommentId },
    {
      $set: {
        resolution: input.resolution,
        note: input.note,
        updatedAt: now,
      },
      $setOnInsert: {
        _id: new ObjectId(),
        projectId: input.video.projectId,
        videoId: input.video._id,
        sourceAssetId: input.sourceAssetId,
        targetAssetId: input.targetAssetId,
        sourceCommentId: input.sourceCommentId,
        createdBy: input.userId,
        createdAt: now,
      },
    },
    { upsert: true },
  );
}

export interface FeedbackResolutionDto {
  sourceCommentId: string;
  sourceAssetId: string;
  resolution: FeedbackResolutionValue;
  note: string | null;
}

export async function listFeedbackResolutions(
  targetAssetId: ObjectId,
): Promise<FeedbackResolutionDto[]> {
  const resolutions = await feedbackResolutionsCollection();
  const documents = await resolutions.find({ targetAssetId }).limit(500).toArray();
  return documents.map((entry) => ({
    sourceCommentId: idToString(entry.sourceCommentId),
    sourceAssetId: idToString(entry.sourceAssetId),
    resolution: entry.resolution,
    note: entry.note,
  }));
}
