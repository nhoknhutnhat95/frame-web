import "server-only";
import { ObjectId, type Filter } from "mongodb";
import { LIST_PAGE_SIZE } from "@/lib/constants";
import { ERROR_CODES, notFound, validationFailed } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  assetsCollection,
  commentsCollection,
  feedbackResolutionsCollection,
  projectMembersCollection,
  reviewRequestsCollection,
  shareLinksCollection,
  tagsCollection,
  videosCollection,
  type AssetVersionDocument,
  type ProjectDocument,
  type VideoDocument,
  type VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import { cursorFilter, decodeCursor, encodeCursor, sortSpec } from "@/server/db/cursor";
import { idToString, serializeAsset } from "@/server/db/serialize";
import { resolveUserNames } from "@/server/db/users";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { isClientVisibleStatus } from "@/server/workflow/transition-policy";
import type { AssetDto } from "@/types/dto";

/**
 * Videos: the logical unit of content. A video owns an ordered list of
 * versions, and the project browser lists videos rather than files, so ten
 * revisions of one advert appear as one card and not ten.
 */

export const MAX_TAGS_PER_VIDEO = 20;

export interface VideoDto {
  id: string;
  projectId: string;
  title: string;
  description: string;
  lifecycleStatus: VideoDocument["lifecycleStatus"];
  tagIds: string[];
  currentVersionId: string | null;
  currentVersionNumber: number;
  approvedVersionId: string | null;
  approvedVersionNumber: number | null;
  workflowStatus: VideoVersionWorkflowStatus | null;
  posterUrl: string | null;
  durationMs: number | null;
  createdByName: string | null;
  internalReviewerIds: string[];
  clientReviewerIds: string[];
  unresolvedFeedbackCount: number;
  updatedAt: string;
  createdAt: string;
}

export interface VideoSortOption {
  field: "updatedAt" | "title" | "createdAt";
  direction: 1 | -1;
}

const SORT_OPTIONS: Record<string, VideoSortOption> = {
  "updated-desc": { field: "updatedAt", direction: -1 },
  "updated-asc": { field: "updatedAt", direction: 1 },
  "name-asc": { field: "title", direction: 1 },
  "name-desc": { field: "title", direction: -1 },
  "created-desc": { field: "createdAt", direction: -1 },
};

export interface ListVideosInput {
  projectId: ObjectId;
  tagIds?: ObjectId[];
  workflowStatuses?: VideoVersionWorkflowStatus[];
  search?: string;
  sort?: string;
  limit?: number;
  cursor?: string;
  /** Client reviewers only ever see videos that reached the client stage. */
  clientVisibleOnly?: boolean;
  /** Restricts to videos where the user is the named reviewer. */
  assignedToUserId?: string;
  assignedAs?: "internal" | "client";
}

export async function listVideos(
  input: ListVideosInput,
): Promise<{ items: VideoDto[]; nextCursor: string | null }> {
  const videos = await videosCollection();
  const limit = Math.min(input.limit ?? LIST_PAGE_SIZE, 100);
  const sortField = SORT_OPTIONS[input.sort ?? "updated-desc"] ?? SORT_OPTIONS["updated-desc"];
  const cursor = decodeCursor(input.cursor);

  const filter: Filter<VideoDocument> = {
    projectId: input.projectId,
    lifecycleStatus: "active",
    ...cursorFilter<VideoDocument>(cursor, sortField),
  };

  if (input.tagIds && input.tagIds.length > 0) filter.tagIds = { $in: input.tagIds };

  if (input.assignedToUserId && input.assignedAs) {
    filter[input.assignedAs === "internal" ? "internalReviewerIds" : "clientReviewerIds"] =
      input.assignedToUserId;
  }

  if (input.search?.trim()) {
    // Escaped literal, never interpreted as a pattern.
    const pattern = new RegExp(input.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ title: pattern }, { description: pattern }];
  }

  const documents = await videos
    .find(filter)
    .sort(sortSpec(sortField))
    .limit(limit + 1)
    .toArray();

  const hasMore = documents.length > limit;
  const page = hasMore ? documents.slice(0, limit) : documents;
  const last = page[page.length - 1];

  let items = await decorateVideos(page);

  // Workflow status lives on the version, so it is filtered after decoration.
  if (input.workflowStatuses && input.workflowStatuses.length > 0) {
    items = items.filter(
      (video) => video.workflowStatus != null && input.workflowStatuses!.includes(video.workflowStatus),
    );
  }
  if (input.clientVisibleOnly) {
    items = items.filter(
      (video) => video.workflowStatus != null && isClientVisibleStatus(video.workflowStatus),
    );
  }

  return {
    items,
    nextCursor:
      hasMore && last
        ? encodeCursor(sortField.field === "title" ? last.title : last[sortField.field], last._id)
        : null,
  };
}

/**
 * Loads the per-video extras in bulk: the current version, its poster and
 * status, and the count of feedback still open. One query per collection, never
 * one per video.
 */
async function decorateVideos(videos: VideoDocument[]): Promise<VideoDto[]> {
  if (videos.length === 0) return [];

  const assets = await assetsCollection();
  const comments = await commentsCollection();

  const assetIds = videos
    .flatMap((video) => [video.currentAssetId, video.approvedAssetId])
    .filter((id): id is ObjectId => id != null);

  const versionDocs = assetIds.length
    ? ((await assets.find({ _id: { $in: assetIds } }).toArray()) as AssetVersionDocument[])
    : [];
  const versionById = new Map(versionDocs.map((doc) => [doc._id.toHexString(), doc]));

  const currentIds = videos
    .map((video) => video.currentAssetId)
    .filter((id): id is ObjectId => id != null);

  const openCounts = currentIds.length
    ? await comments
        .aggregate<{ _id: ObjectId; count: number }>([
          { $match: { assetId: { $in: currentIds }, status: "open" } },
          { $group: { _id: "$assetId", count: { $sum: 1 } } },
        ])
        .toArray()
    : [];
  const openByAsset = new Map(openCounts.map((entry) => [entry._id.toHexString(), entry.count]));

  const names = await resolveUserNames(videos.map((video) => video.createdBy));

  return videos.map((video) => {
    const current = video.currentAssetId
      ? versionById.get(video.currentAssetId.toHexString())
      : undefined;
    const approved = video.approvedAssetId
      ? versionById.get(video.approvedAssetId.toHexString())
      : undefined;

    return {
      id: idToString(video._id),
      projectId: idToString(video.projectId),
      title: video.title,
      description: video.description,
      lifecycleStatus: video.lifecycleStatus,
      tagIds: video.tagIds.map(idToString),
      currentVersionId: current ? idToString(current._id) : null,
      currentVersionNumber: current?.versionNumber ?? video.latestVersionNumber,
      approvedVersionId: approved ? idToString(approved._id) : null,
      approvedVersionNumber: approved?.versionNumber ?? null,
      workflowStatus: current?.workflowStatus ?? null,
      posterUrl: current?.posterKey ? `/api/assets/${idToString(current._id)}/poster` : null,
      durationMs: current?.durationMs ?? null,
      createdByName: names.get(video.createdBy) ?? null,
      internalReviewerIds: video.internalReviewerIds,
      clientReviewerIds: video.clientReviewerIds,
      unresolvedFeedbackCount: current ? (openByAsset.get(current._id.toHexString()) ?? 0) : 0,
      updatedAt: video.updatedAt.toISOString(),
      createdAt: video.createdAt.toISOString(),
    };
  });
}

export async function getVideoDto(video: VideoDocument): Promise<VideoDto> {
  const [dto] = await decorateVideos([video]);
  return dto;
}

export interface CreateVideoInput {
  project: ProjectDocument;
  title: string;
  description: string;
  tagIds: ObjectId[];
  internalReviewerIds: string[];
  clientReviewerIds: string[];
  createdBy: string;
}

export async function createVideo(input: CreateVideoInput): Promise<VideoDocument> {
  await assertTagsBelongToProject(input.project._id, input.tagIds);
  await assertReviewersAreMembers(input.project._id, input.internalReviewerIds, "internal_reviewer");
  await assertReviewersAreMembers(input.project._id, input.clientReviewerIds, "client_reviewer");

  const videos = await videosCollection();
  const now = new Date();

  const document: VideoDocument = {
    _id: new ObjectId(),
    workspaceId: input.project.workspaceId,
    projectId: input.project._id,
    title: input.title,
    description: input.description,
    lifecycleStatus: "active",
    tagIds: input.tagIds.slice(0, MAX_TAGS_PER_VIDEO),
    internalReviewerIds: input.internalReviewerIds,
    clientReviewerIds: input.clientReviewerIds,
    // Filled by the first upload; a video with no version is cleaned up.
    currentAssetId: null,
    approvedAssetId: null,
    latestVersionNumber: 0,
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    deletedAt: null,
  };

  await videos.insertOne(document);
  logger.info({
    action: "video.create",
    resourceId: idToString(document._id),
    userId: input.createdBy,
  });
  return document;
}

export interface UpdateVideoInput {
  title?: string;
  description?: string;
  tagIds?: ObjectId[];
  internalReviewerIds?: string[];
  clientReviewerIds?: string[];
  lifecycleStatus?: VideoDocument["lifecycleStatus"];
}

export async function updateVideo(
  video: VideoDocument,
  changes: UpdateVideoInput,
  actorId: string,
): Promise<VideoDocument> {
  if (changes.tagIds) await assertTagsBelongToProject(video.projectId, changes.tagIds);
  if (changes.internalReviewerIds) {
    await assertReviewersAreMembers(
      video.projectId,
      changes.internalReviewerIds,
      "internal_reviewer",
    );
  }
  if (changes.clientReviewerIds) {
    await assertReviewersAreMembers(video.projectId, changes.clientReviewerIds, "client_reviewer");
  }

  const videos = await videosCollection();
  const now = new Date();

  const update: Record<string, unknown> = { updatedAt: now };
  if (changes.title !== undefined) update.title = changes.title;
  if (changes.description !== undefined) update.description = changes.description;
  if (changes.tagIds !== undefined) update.tagIds = changes.tagIds.slice(0, MAX_TAGS_PER_VIDEO);
  if (changes.internalReviewerIds !== undefined) {
    update.internalReviewerIds = changes.internalReviewerIds;
  }
  if (changes.clientReviewerIds !== undefined) {
    update.clientReviewerIds = changes.clientReviewerIds;
  }
  if (changes.lifecycleStatus !== undefined) {
    update.lifecycleStatus = changes.lifecycleStatus;
    update.archivedAt = changes.lifecycleStatus === "archived" ? now : null;
  }

  const updated = await videos.findOneAndUpdate(
    { _id: video._id },
    { $set: update },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Video not found");

  logger.info({
    action: "video.update",
    resourceId: idToString(video._id),
    userId: actorId,
    fields: Object.keys(changes).join(","),
  });
  return updated;
}

/** Soft delete: the whole logical video, never a single version. */
export async function softDeleteVideo(video: VideoDocument, actorId: string): Promise<void> {
  const videos = await videosCollection();
  const now = new Date();
  await videos.updateOne(
    { _id: video._id },
    { $set: { lifecycleStatus: "deleted", deletedAt: now, updatedAt: now } },
  );
  logger.info({ action: "video.delete", resourceId: idToString(video._id), userId: actorId });
}

/** Hard delete, used by project cascade. Removes every version and its media. */
export async function purgeVideo(video: VideoDocument): Promise<void> {
  const [assets, comments, requests, resolutions, shareLinks] = await Promise.all([
    assetsCollection(),
    commentsCollection(),
    reviewRequestsCollection(),
    feedbackResolutionsCollection(),
    shareLinksCollection(),
  ]);

  const versions = await assets.find({ videoId: video._id }, { projection: { _id: 1 } }).toArray();

  await Promise.all([
    comments.deleteMany({ assetId: { $in: versions.map((v) => v._id) } }),
    requests.deleteMany({ videoId: video._id }),
    resolutions.deleteMany({ videoId: video._id }),
    shareLinks.deleteMany({ assetId: { $in: versions.map((v) => v._id) } }),
  ]);

  const storage = getMediaStorage();
  for (const version of versions) {
    try {
      await storage.deleteAssetDirectory({
        workspaceId: idToString(video.workspaceId),
        projectId: idToString(video.projectId),
        assetId: idToString(version._id),
      });
    } catch {
      // Left for reconcile:storage; the database is already consistent.
    }
  }

  await assets.deleteMany({ videoId: video._id });
  const videos = await videosCollection();
  await videos.deleteOne({ _id: video._id });
}

async function assertTagsBelongToProject(projectId: ObjectId, tagIds: ObjectId[]): Promise<void> {
  if (tagIds.length === 0) return;
  if (tagIds.length > MAX_TAGS_PER_VIDEO) {
    throw validationFailed(`A video can carry at most ${MAX_TAGS_PER_VIDEO} tags`);
  }

  const tags = await tagsCollection();
  const found = await tags.countDocuments({
    _id: { $in: tagIds },
    projectId,
    archivedAt: null,
  });
  if (found !== new Set(tagIds.map(idToString)).size) {
    throw validationFailed("One or more tags do not belong to this project");
  }
}

/**
 * Reviewers must be active members holding the matching role. Without this a
 * client could be assigned to review something they cannot open.
 */
async function assertReviewersAreMembers(
  projectId: ObjectId,
  userIds: string[],
  role: "internal_reviewer" | "client_reviewer",
): Promise<void> {
  if (userIds.length === 0) return;

  const members = await projectMembersCollection();
  const found = await members
    .find({ projectId, userId: { $in: userIds }, status: "active", roles: role })
    .toArray();

  if (found.length !== new Set(userIds).size) {
    throw validationFailed(
      role === "internal_reviewer"
        ? "Every internal reviewer must be an active project member with that role"
        : "Every client reviewer must be an active project member with that role",
    );
  }
}

/** Version DTO, including the workflow fields the review screen needs. */
export interface VersionDto extends AssetDto {
  videoId: string;
  versionNumber: number;
  changeSummary: string;
  workflowStatus: VideoVersionWorkflowStatus;
  workflowRevision: number;
  basedOnVersionId: string | null;
  isCurrent: boolean;
  isApproved: boolean;
  internalApprovedAt: string | null;
  clientSubmittedAt: string | null;
  /** Chosen at submit time; the approver sees it and may change it. */
  requestedClientReviewType: "standard" | "urgent" | null;
}

export function serializeVersion(
  version: AssetVersionDocument,
  video: VideoDocument,
  extra: { uploadedByName?: string | null } = {},
): VersionDto {
  return {
    ...serializeAsset(version, extra),
    videoId: idToString(version.videoId),
    versionNumber: version.versionNumber,
    changeSummary: version.changeSummary,
    workflowStatus: version.workflowStatus,
    workflowRevision: version.workflowRevision,
    basedOnVersionId: version.basedOnAssetId ? idToString(version.basedOnAssetId) : null,
    isCurrent: video.currentAssetId?.equals(version._id) ?? false,
    isApproved: video.approvedAssetId?.equals(version._id) ?? false,
    internalApprovedAt: version.internalApprovedAt?.toISOString() ?? null,
    clientSubmittedAt: version.clientSubmittedAt?.toISOString() ?? null,
    requestedClientReviewType: version.requestedClientReviewType ?? null,
  };
}
