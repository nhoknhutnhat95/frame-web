import "server-only";
import { ObjectId } from "mongodb";
import { conflict, ERROR_CODES, notFound, validationFailed } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  tagsCollection,
  videosCollection,
  type ProjectDocument,
  type TagDocument,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { isDuplicateKeyError } from "@/server/activity/activity-service";

/**
 * Project tags.
 *
 * Scoped to one project in Phase 2, unique case-insensitively among live tags,
 * and archived rather than deleted so historical activity keeps making sense.
 */

export const TAG_COLORS = [
  "violet",
  "blue",
  "emerald",
  "amber",
  "rose",
  "cyan",
  "slate",
] as const;
export type TagColor = (typeof TAG_COLORS)[number];

export const TAG_NAME_MAX = 40;

/** Case-insensitive, whitespace-collapsed key used for the uniqueness index. */
export function normalizeTagName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export interface TagDto {
  id: string;
  name: string;
  color: string;
  videoCount: number;
  createdAt: string;
}

export async function listTags(projectId: ObjectId, includeArchived = false): Promise<TagDto[]> {
  const tags = await tagsCollection();
  const videos = await videosCollection();

  const documents = await tags
    .find({ projectId, ...(includeArchived ? {} : { archivedAt: null }) })
    .sort({ name: 1 })
    .limit(200)
    .toArray();

  if (documents.length === 0) return [];

  // One aggregation for all counts rather than a query per tag.
  const counts = await videos
    .aggregate<{ _id: ObjectId; count: number }>([
      { $match: { projectId, lifecycleStatus: "active" } },
      { $unwind: "$tagIds" },
      { $group: { _id: "$tagIds", count: { $sum: 1 } } },
    ])
    .toArray();
  const countById = new Map(counts.map((entry) => [entry._id.toHexString(), entry.count]));

  return documents.map((tag) => ({
    id: idToString(tag._id),
    name: tag.name,
    color: tag.color,
    videoCount: countById.get(tag._id.toHexString()) ?? 0,
    createdAt: tag.createdAt.toISOString(),
  }));
}

export interface CreateTagInput {
  project: ProjectDocument;
  name: string;
  color: TagColor;
  createdBy: string;
}

export async function createTag(input: CreateTagInput): Promise<TagDocument> {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length === 0 || name.length > TAG_NAME_MAX) {
    throw validationFailed(`A tag name must be 1 to ${TAG_NAME_MAX} characters`);
  }

  const tags = await tagsCollection();
  const now = new Date();

  const document: TagDocument = {
    _id: new ObjectId(),
    workspaceId: input.project.workspaceId,
    projectId: input.project._id,
    name,
    nameNormalized: normalizeTagName(name),
    color: input.color,
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
  };

  try {
    await tags.insertOne(document);
  } catch (error) {
    // The partial unique index covers live tags only.
    if (isDuplicateKeyError(error)) {
      throw conflict(ERROR_CODES.CONFLICT, `A tag called "${name}" already exists here`);
    }
    throw error;
  }

  logger.info({
    action: "tag.create",
    resourceId: idToString(document._id),
    userId: input.createdBy,
  });
  return document;
}

export async function updateTag(
  tagId: ObjectId,
  changes: { name?: string; color?: TagColor },
  actorId: string,
): Promise<TagDocument> {
  const tags = await tagsCollection();
  const update: Record<string, unknown> = { updatedAt: new Date() };

  if (changes.name !== undefined) {
    const name = changes.name.trim().replace(/\s+/g, " ");
    if (name.length === 0 || name.length > TAG_NAME_MAX) {
      throw validationFailed(`A tag name must be 1 to ${TAG_NAME_MAX} characters`);
    }
    update.name = name;
    update.nameNormalized = normalizeTagName(name);
  }
  if (changes.color !== undefined) update.color = changes.color;

  try {
    const updated = await tags.findOneAndUpdate(
      { _id: tagId, archivedAt: null },
      { $set: update },
      { returnDocument: "after" },
    );
    if (!updated) throw notFound(ERROR_CODES.NOT_FOUND, "Tag not found");

    logger.info({ action: "tag.update", resourceId: idToString(tagId), userId: actorId });
    return updated;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw conflict(ERROR_CODES.CONFLICT, "Another tag already uses that name");
    }
    throw error;
  }
}

/**
 * Archives a tag and detaches it from every video.
 *
 * Archive rather than delete: activity records that mention the tag stay
 * meaningful, and the name becomes available again because the uniqueness index
 * only covers live tags.
 */
export async function archiveTag(tagId: ObjectId, actorId: string): Promise<void> {
  const tags = await tagsCollection();
  const videos = await videosCollection();
  const now = new Date();

  const result = await tags.updateOne(
    { _id: tagId, archivedAt: null },
    { $set: { archivedAt: now, updatedAt: now } },
  );
  if (result.matchedCount === 0) throw notFound(ERROR_CODES.NOT_FOUND, "Tag not found");

  await videos.updateMany({ tagIds: tagId }, { $pull: { tagIds: tagId }, $set: { updatedAt: now } });

  logger.info({ action: "tag.archive", resourceId: idToString(tagId), userId: actorId });
}

/** Resolves tag ids from a query string, keeping only live tags in the project. */
export async function resolveTagIds(
  projectId: ObjectId,
  rawIds: string[],
): Promise<ObjectId[]> {
  const valid = rawIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  if (valid.length === 0) return [];

  const tags = await tagsCollection();
  const found = await tags
    .find({ _id: { $in: valid }, projectId, archivedAt: null }, { projection: { _id: 1 } })
    .toArray();
  return found.map((tag) => tag._id);
}
