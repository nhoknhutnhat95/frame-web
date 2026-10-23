import "server-only";
import { ObjectId } from "mongodb";
import { conflict, ERROR_CODES, notFound } from "@/lib/errors";
import {
  assetsCollection,
  videosCollection,
  type AssetVersionDocument,
  type ProjectDocument,
  type VideoDocument,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { recordActivity } from "@/server/activity/activity-service";
import { createVideo } from "@/server/videos/video-service";
import type { MediaKind } from "@/lib/media-kind";
import {
  allocateVersionNumber,
  assertCanCreateVersionFrom,
  kindOfCard,
  latestVersionOn,
  attachVersionFields,
  promoteToCurrentVersion,
} from "@/server/videos/version-service";

/**
 * Bridges the MVP upload pipeline to the Phase 2 video model.
 *
 * The chunked upload itself is unchanged: it still produces one asset. What is
 * new is that the asset is claimed as version N of a video, either an existing
 * one being revised or a new one created for this upload.
 */

export interface ResolveTargetInput {
  project: ProjectDocument;
  /** What is being uploaded, which decides the line of versions it joins. */
  kind: MediaKind;
  videoId?: string;
  /** Where a newly created video lands. Null is the project root. */
  folderId?: ObjectId | null;
  videoTitle?: string;
  /** Tags for a card this upload brings into existence. Ignored for a version. */
  tagIds?: ObjectId[];
  displayName: string;
  userId: string;
  defaultInternalReviewerIds?: string[];
  defaultClientReviewerIds?: string[];
}

export interface UploadTarget {
  video: VideoDocument;
  basedOn: AssetVersionDocument | null;
}

/**
 * Decides which video an upload belongs to, and validates that a new version is
 * permitted, *before* any bytes are accepted. Discovering the version is not
 * allowed after a 5 GB transfer would be a poor trade.
 */
export async function resolveUploadTarget(input: ResolveTargetInput): Promise<UploadTarget> {
  if (input.videoId) {
    if (!ObjectId.isValid(input.videoId)) {
      throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");
    }

    const videos = await videosCollection();
    const video = await videos.findOne({
      _id: new ObjectId(input.videoId),
      projectId: input.project._id,
      lifecycleStatus: "active",
    });
    if (!video) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

    const cardKind = await kindOfCard(video._id);

    // Same kind as the card: a new version of it.
    if (cardKind == null || cardKind === input.kind) {
      const basedOn = await latestVersionOn(video._id);
      if (basedOn) await assertCanCreateVersionFrom(video, basedOn);
      return { video, basedOn };
    }

    // A different kind. The only sense that makes is media made from a script,
    // and that is not a version of the script — it is a new asset, with its own
    // card and its own line of versions, pointing back at the words it came
    // from. Anything else is a mistake worth refusing plainly.
    //
    // Whatever stage the script is at. Nothing has to wait for the words to be
    // signed off any more — a cut does not even need a script — so pointing one
    // at a script still in review is filing it, not jumping a queue.
    if (cardKind !== "script") {
      throw conflict(
        ERROR_CODES.CONFLICT,
        `Thẻ này là ${cardKind}. Một ${input.kind} thuộc về một thẻ của riêng nó.`,
      );
    }

    const made = await createVideo({
      project: input.project,
      folderId: video.folderId ?? null,
      scriptVideoId: video._id,
      title: (input.videoTitle ?? input.displayName).trim(),
      description: "",
      tagIds: input.tagIds ?? [],
      internalReviewerIds: video.internalReviewerIds,
      clientReviewerIds: video.clientReviewerIds,
      createdBy: input.userId,
    });

    return { video: made, basedOn: null };
  }

  // No video id: this upload starts a new piece of content, of any kind, and it
  // belongs in whichever folder the person was looking at when they chose it.
  const video = await createVideo({
    project: input.project,
    folderId: input.folderId ?? null,
    title: (input.videoTitle ?? input.displayName).trim(),
    description: "",
    tagIds: input.tagIds ?? [],
    internalReviewerIds: input.defaultInternalReviewerIds ?? [],
    clientReviewerIds: input.defaultClientReviewerIds ?? [],
    createdBy: input.userId,
  });

  return { video, basedOn: null };
}

export interface ClaimVersionInput {
  assetId: ObjectId;
  video: VideoDocument;
  basedOnAssetId: ObjectId | null;
  changeSummary: string;
  userId: string;
}

/**
 * Turns a completed asset into the newest version of its video.
 *
 * The version number comes from an atomic counter, so two uploads finishing at
 * the same moment get distinct numbers.
 */
export async function claimAssetAsVersion(input: ClaimVersionInput): Promise<void> {
  const versionNumber = await allocateVersionNumber(input.video._id);

  await attachVersionFields({
    assetId: input.assetId,
    video: input.video,
    versionNumber,
    basedOnAssetId: input.basedOnAssetId,
    changeSummary:
      input.changeSummary.trim() ||
      (versionNumber === 1 ? "Phiên bản đầu tiên" : `Phiên bản ${versionNumber}`),
  });

  await promoteToCurrentVersion(input.video, input.assetId, input.video.currentAssetId);

  await recordActivity({
    projectId: input.video.projectId,
    videoId: input.video._id,
    assetId: input.assetId,
    actor: { type: "user", userId: input.userId },
    action: "version.uploaded",
    entityType: "version",
    entityId: idToString(input.assetId),
    summary: `Tải lên v${versionNumber} của "${input.video.title}"`,
    metadata: { versionNumber },
    dedupeKey: `version-uploaded:${idToString(input.assetId)}`,
  });
}

/** Removes a video that never received its first version. Never a link (D154). */
export async function discardEmptyVideo(videoId: ObjectId): Promise<void> {
  const videos = await videosCollection();
  const assets = await assetsCollection();

  const remaining = await assets.countDocuments({ videoId, status: { $ne: "deleted" } });
  if (remaining > 0) return;

  await videos.deleteOne({ _id: videoId, currentAssetId: null, link: null });
}

/**
 * Removes the cards whose first upload never produced a version, made before
 * `olderThan`. Returns how many went.
 *
 * Only cards with no versions at all, so one that lost a later upload keeps
 * its history — and never a link (D154). A link has no version by design;
 * taken for an upload that never finished, every script link on the server
 * would go the first night the clean-up ran.
 */
export async function discardAbandonedCards(olderThan: Date): Promise<number> {
  const videos = await videosCollection();
  const assets = await assetsCollection();
  const empties = await videos
    .find({ currentAssetId: null, link: null, createdAt: { $lte: olderThan } })
    .toArray();

  let discarded = 0;
  for (const video of empties) {
    if ((await assets.countDocuments({ videoId: video._id })) > 0) continue;
    await videos.deleteOne({ _id: video._id, currentAssetId: null, link: null });
    discarded += 1;
  }
  return discarded;
}
