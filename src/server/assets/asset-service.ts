import "server-only";
import type { ObjectId } from "mongodb";
import { LIST_PAGE_SIZE } from "@/lib/constants";
import { ERROR_CODES, notFound } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  assetsCollection,
  authUsersCollection,
  commentsCollection,
  shareLinksCollection,
  uploadSessionsCollection,
  type AssetDocument,
} from "@/server/db/collections";
import { idToString, serializeAsset } from "@/server/db/serialize";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import type { AssetSort } from "@/schemas/asset";
import type { AssetDto, PaginatedDto } from "@/types/dto";

/**
 * Asset reads and writes. Authorization happens before these are called.
 */

const SORT_SPECS: Record<AssetSort, Record<string, 1 | -1>> = {
  "name-asc": { displayName: 1, _id: 1 },
  "name-desc": { displayName: -1, _id: -1 },
  "updated-desc": { updatedAt: -1, _id: -1 },
  "updated-asc": { updatedAt: 1, _id: 1 },
};

/** Resolves uploader display names in one query for a page of assets. */
async function uploaderNames(assets: AssetDocument[]): Promise<Map<string, string>> {
  const ids = [...new Set(assets.map((asset) => asset.uploadedBy))];
  if (ids.length === 0) return new Map();

  const users = await authUsersCollection();
  const documents = await users
    .find({ $or: [{ id: { $in: ids } }, { _id: { $in: ids as never } }] })
    .toArray();

  const names = new Map<string, string>();
  for (const user of documents) {
    const key = user.id ?? String(user._id);
    if (user.name) names.set(key, user.name);
    else if (user.email) names.set(key, user.email);
  }
  return names;
}

export interface ListAssetsInput {
  projectId: ObjectId;
  sort?: AssetSort;
  limit?: number;
}

export async function listAssets(input: ListAssetsInput): Promise<PaginatedDto<AssetDto>> {
  const assets = await assetsCollection();
  const limit = Math.min(input.limit ?? LIST_PAGE_SIZE, 100);

  const documents = await assets
    .find({ projectId: input.projectId, status: { $ne: "deleted" } })
    .sort(SORT_SPECS[input.sort ?? "updated-desc"])
    .limit(limit + 1)
    .toArray();

  const hasMore = documents.length > limit;
  const page = hasMore ? documents.slice(0, limit) : documents;
  const names = await uploaderNames(page);

  return {
    items: page.map((asset) =>
      serializeAsset(asset, { uploadedByName: names.get(asset.uploadedBy) ?? null }),
    ),
    nextCursor: hasMore ? idToString(page[page.length - 1]._id) : null,
  };
}

export async function getAssetDto(asset: AssetDocument): Promise<AssetDto> {
  const names = await uploaderNames([asset]);
  return serializeAsset(asset, { uploadedByName: names.get(asset.uploadedBy) ?? null });
}

/** Ordered ids for the review page's "1 of N" navigation. */
export async function listAssetIdsForProject(projectId: ObjectId): Promise<string[]> {
  const assets = await assetsCollection();
  const documents = await assets
    .find({ projectId, status: { $ne: "deleted" } }, { projection: { _id: 1 } })
    .sort({ updatedAt: -1, _id: -1 })
    .limit(500)
    .toArray();
  return documents.map((asset) => idToString(asset._id));
}

export async function renameAsset(
  assetId: ObjectId,
  displayName: string,
  actorId: string,
): Promise<AssetDto> {
  const assets = await assetsCollection();
  const updated = await assets.findOneAndUpdate(
    { _id: assetId, status: { $ne: "deleted" } },
    { $set: { displayName, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Video not found");

  logger.info({ action: "asset.rename", resourceId: idToString(assetId), userId: actorId });
  return getAssetDto(updated);
}

/**
 * Removes the asset, its comments, share links and upload sessions, then the
 * media directory. A filesystem failure is logged, not thrown: the database is
 * already consistent and `reconcile:storage` cleans up leftovers.
 */
export async function deleteAsset(asset: AssetDocument, actorId: string): Promise<void> {
  const [assets, comments, shareLinks, uploads] = await Promise.all([
    assetsCollection(),
    commentsCollection(),
    shareLinksCollection(),
    uploadSessionsCollection(),
  ]);

  await Promise.all([
    comments.deleteMany({ assetId: asset._id }),
    shareLinks.deleteMany({ assetId: asset._id }),
    uploads.deleteMany({ assetId: asset._id }),
  ]);
  await assets.deleteOne({ _id: asset._id });

  try {
    await getMediaStorage().deleteAssetDirectory({
      workspaceId: idToString(asset.workspaceId),
      projectId: idToString(asset.projectId),
      assetId: idToString(asset._id),
    });
  } catch (error) {
    logger.warn({
      action: "asset.delete.storage",
      resourceId: idToString(asset._id),
      resultCode: error instanceof Error ? error.name : "unknown",
    });
  }

  logger.info({ action: "asset.delete", resourceId: idToString(asset._id), userId: actorId });
}
