import "server-only";
import { ObjectId } from "mongodb";
import { conflict, ERROR_CODES, notFound, validationFailed } from "@/lib/errors";
import {
  assetsCollection,
  feedbackResolutionsCollection,
  videosCollection,
  type AssetDocument,
  type AssetVersionDocument,
  type ClientReviewRequestType,
  type FeedbackResolutionValue,
  type VideoDocument,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { canCreateNewVersionFrom, isVersionLocked } from "@/server/workflow/transition-policy";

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
      "This file has not been linked to a video yet. Run the Phase 2 migration.",
    );
  }
  return asset as AssetVersionDocument;
}

/**
 * Allocates the next version number for a video.
 *
 * `findOneAndUpdate` with `$inc` is atomic, so two uploads racing each other
 * get 2 and 3 rather than both getting 2. The unique index on
 * `{ videoId, versionNumber }` is the backstop.
 */
export async function allocateVersionNumber(videoId: ObjectId): Promise<number> {
  const videos = await videosCollection();
  const updated = await videos.findOneAndUpdate(
    { _id: videoId },
    { $inc: { latestVersionNumber: 1 }, $set: { updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Video not found");
  return updated.latestVersionNumber;
}

export interface AttachVersionInput {
  assetId: ObjectId;
  video: VideoDocument;
  versionNumber: number;
  basedOnAssetId: ObjectId | null;
  changeSummary: string;
  clientReviewType: ClientReviewRequestType | null;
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
        internalApprovedAt: null,
        internalApprovedBy: null,
        clientSubmittedAt: null,
        clientApprovedAt: null,
        clientApprovedBy: null,
        activeClientReviewRequestId: null,
        requestedClientReviewType: input.clientReviewType,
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

export async function listVersions(videoId: ObjectId): Promise<AssetVersionDocument[]> {
  const assets = await assetsCollection();
  const documents = await assets
    .find({ videoId, status: { $ne: "deleted" } })
    .sort({ versionNumber: -1 })
    .limit(200)
    .toArray();
  return documents as AssetVersionDocument[];
}

export async function getVersion(assetId: ObjectId): Promise<AssetVersionDocument> {
  const assets = await assetsCollection();
  const asset = await assets.findOne({ _id: assetId, status: { $ne: "deleted" } });
  if (!asset) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Version not found");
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
    throw validationFailed("That version belongs to a different video");
  }

  if (basedOn.versionNumber !== video.latestVersionNumber) {
    throw conflict(
      ERROR_CODES.CONFLICT,
      `Only the newest version can be revised. This video is on v${video.latestVersionNumber}.`,
    );
  }

  if (isVersionLocked(basedOn.workflowStatus)) {
    throw conflict(
      ERROR_CODES.CONFLICT,
      "This version is still under review. Wait for a decision before uploading a new one.",
    );
  }

  if (basedOn.workflowStatus === "approved") {
    throw conflict(
      ERROR_CODES.CONFLICT,
      "This version is approved. An admin has to reopen the video before a new version can be uploaded.",
    );
  }

  if (!canCreateNewVersionFrom(basedOn.workflowStatus)) {
    throw conflict(
      ERROR_CODES.CONFLICT,
      `A new version cannot be created while the current one is ${basedOn.workflowStatus.replace(/_/g, " ")}`,
    );
  }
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
        workspaceId: input.video.workspaceId,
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
