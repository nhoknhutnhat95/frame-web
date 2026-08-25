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
import { versionRefusalReason } from "@/lib/video-versioning";
import { mediaKindOf, type MediaKind } from "@/lib/media-kind";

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
      "This file has not been linked to an asset yet. Run the Phase 2 migration.",
    );
  }
  return asset as AssetVersionDocument;
}

/**
 * The newest version of one kind on this card, or null if it has none yet.
 *
 * A card holds a line of versions per kind: the script has its own v1, v2, and
 * so does the cut made from it. Asking "may I upload another one" is a question
 * about the line being added to, never about whichever version the card happens
 * to be showing.
 */
export async function latestVersionOfKind(
  videoId: ObjectId,
  kind: MediaKind,
): Promise<AssetVersionDocument | null> {
  const assets = await assetsCollection();
  const rows = (await assets
    .find({ videoId, status: { $ne: "deleted" } })
    .sort({ _id: -1 })
    .toArray()) as AssetVersionDocument[];

  return rows.find((row) => mediaKindOf(row) === kind) ?? null;
}

/**
 * The next version number on one kind's line.
 *
 * Counted from that line rather than from a counter on the card, so a script
 * and the video made from it both start at v1 — and neither is described as a
 * revision of the other, which is what a shared counter said.
 */
export async function allocateVersionNumber(
  videoId: ObjectId,
  kind: MediaKind,
): Promise<number> {
  const assets = await assetsCollection();
  const rows = (await assets
    .find({ videoId, status: { $ne: "deleted" } })
    .toArray()) as AssetVersionDocument[];

  // The highest number reached on this line, not how many survive on it.
  // Counting handed out a number that was already taken as soon as a version
  // in the middle of the line was deleted.
  const highest = rows
    .filter((row) => mediaKindOf(row) === kind)
    .reduce((top, row) => Math.max(top, row.versionNumber ?? 0), 0);

  // The card's own counter still moves, because the review queue and the
  // activity feed order by it and neither cares which line a version is on.
  const videos = await videosCollection();
  const updated = await videos.findOneAndUpdate(
    { _id: videoId },
    { $inc: { latestVersionNumber: 1 }, $set: { updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Asset not found");

  return highest + 1;
}

/**
 * Whether the words have been signed off.
 *
 * Nothing is made until the script is approved, so the first version of any
 * other kind waits on it. A card that has no script at all predates this and is
 * left alone rather than being retrospectively blocked.
 */
export async function assertScriptApproved(video: VideoDocument): Promise<void> {
  const script = await latestVersionOfKind(video._id, "script");
  if (!script) return;
  if (script.workflowStatus === "approved") return;

  throw conflict(
    ERROR_CODES.CONFLICT,
    "The script has not been approved yet. Everything else on this card waits for it.",
  );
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
    throw validationFailed("That version belongs to a different asset");
  }

  // Only the newest of its own kind may be built on. `video.latestVersionNumber`
  // counts every line at once, so comparing a per-line number against it said a
  // script at v1 was stale the moment a cut existed.
  const newest = await latestVersionOfKind(video._id, mediaKindOf(basedOn));
  if (newest && !newest._id.equals(basedOn._id)) {
    throw conflict(
      ERROR_CODES.CONFLICT,
      `Only the newest version can be revised. This one is on v${newest.versionNumber}.`,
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
