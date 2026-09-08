import "server-only";
import { ObjectId, type Collection, type Filter } from "mongodb";
import { conflict, ERROR_CODES, notFound, validationFailed } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  assetsCollection,
  foldersCollection,
  videosCollection,
  type FolderDocument,
  type ProjectDocument,
  type VideoDocument,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { NAME_COLLATION } from "@/server/db/collation";
import { isDuplicateKeyError } from "@/server/activity/activity-service";

/**
 * Folders inside a project.
 *
 * A folder stores its whole ancestor chain, not just its parent. That is the
 * one decision the rest of this module leans on: the breadcrumb, the subtree a
 * move has to carry, and the guard against dropping a folder inside itself all
 * become single indexed queries instead of recursive walks.
 *
 * Nothing here deletes content. Deleting a folder lifts what it held up to the
 * parent, so no video is ever destroyed as a side effect of tidying up.
 */

export const MAX_FOLDER_NAME_LENGTH = 80;
/** Deep enough for any real structure, shallow enough that a path still reads. */
export const MAX_FOLDER_DEPTH = 8;

export interface FolderDto {
  id: string;
  projectId: string;
  parentFolderId: string | null;
  name: string;
  /** Outermost first, excluding this folder. */
  ancestorIds: string[];
  /** Child folders plus videos sitting directly in this folder. */
  itemCount: number;
  /** Bytes of every version under this folder, at any depth. */
  byteSize: number;
  /** Up to four posters from inside, for the folder's preview mosaic. */
  previewPosterUrls: string[];
  createdAt: string;
  updatedAt: string;
}

export interface BreadcrumbDto {
  id: string;
  name: string;
}

function normaliseName(raw: string): string {
  // Collapse whitespace so "A  B" and "A B" cannot both exist looking alike.
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) throw validationFailed("Thư mục cần có tên");
  if (name.length > MAX_FOLDER_NAME_LENGTH) {
    throw validationFailed(`Tên thư mục không được dài quá ${MAX_FOLDER_NAME_LENGTH} ký tự`);
  }
  // A name is a path segment on screen; these would make it ambiguous.
  if (name === "." || name === ".." || name.includes("/") || name.includes("\\")) {
    throw validationFailed("Tên thư mục không được chứa dấu gạch chéo");
  }
  return name;
}

/**
 * Refuses a name already taken beside the destination.
 *
 * The unique index is what makes this safe under a race; this check is what
 * makes the refusal a sentence rather than a driver error, and it keeps the
 * rule true on a database whose indexes have not been built. Case-insensitive
 * here in code, matching the collation on the index.
 */
async function assertNameFree(
  projectId: ObjectId,
  parentFolderId: ObjectId | null,
  name: string,
  except?: ObjectId,
): Promise<void> {
  const folders = await foldersCollection();
  const siblings = await folders
    .find({ projectId, parentFolderId }, { projection: { _id: 1, name: 1 } })
    .toArray();

  const clash = siblings.some(
    (sibling) =>
      sibling.name.toLocaleLowerCase() === name.toLocaleLowerCase() &&
      !(except && sibling._id.equals(except)),
  );
  if (clash) throw conflict(ERROR_CODES.CONFLICT, `Ở đây đã có một thư mục tên "${name}"`);
}

/** The folder itself, or a 404 that does not confirm the id exists elsewhere. */
export async function requireFolder(
  projectId: ObjectId,
  folderId: string | ObjectId,
): Promise<FolderDocument> {
  if (typeof folderId === "string" && !ObjectId.isValid(folderId)) {
    throw notFound(ERROR_CODES.FOLDER_NOT_FOUND, "Không tìm thấy thư mục");
  }
  const id = typeof folderId === "string" ? new ObjectId(folderId) : folderId;
  const folders = await foldersCollection();
  const folder = await folders.findOne({ _id: id, projectId });
  if (!folder) throw notFound(ERROR_CODES.FOLDER_NOT_FOUND, "Không tìm thấy thư mục");
  return folder;
}

/** Resolves a request's folder id, treating absent, null and "root" alike. */
export async function resolveFolder(
  projectId: ObjectId,
  folderId: string | null | undefined,
): Promise<FolderDocument | null> {
  if (!folderId || folderId === "root") return null;
  return requireFolder(projectId, folderId);
}

export interface CreateFolderInput {
  project: ProjectDocument;
  name: string;
  parent: FolderDocument | null;
  createdBy: string;
}

export async function createFolder(input: CreateFolderInput): Promise<FolderDocument> {
  const name = normaliseName(input.name);
  const ancestorIds = input.parent ? [...input.parent.ancestorIds, input.parent._id] : [];

  if (ancestorIds.length >= MAX_FOLDER_DEPTH) {
    throw conflict(
      ERROR_CODES.CONFLICT,
      `Thư mục chỉ lồng được ${MAX_FOLDER_DEPTH} cấp. Hãy đặt thư mục này lên cao hơn.`,
    );
  }

  await assertNameFree(input.project._id, input.parent?._id ?? null, name);

  const folders = await foldersCollection();
  const now = new Date();
  const document: FolderDocument = {
    _id: new ObjectId(),
    projectId: input.project._id,
    parentFolderId: input.parent?._id ?? null,
    ancestorIds,
    name,
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await folders.insertOne(document);
  } catch (error) {
    // The unique index is the authority here, not a prior read: two people
    // creating "Locations" at the same moment must not both succeed.
    if (isDuplicateKeyError(error)) {
      throw conflict(ERROR_CODES.CONFLICT, `Ở đây đã có một thư mục tên "${name}"`);
    }
    throw error;
  }

  logger.info({
    action: "folder.create",
    resourceId: idToString(document._id),
    userId: input.createdBy,
  });
  return document;
}

export async function renameFolder(
  folder: FolderDocument,
  rawName: string,
): Promise<FolderDocument> {
  const name = normaliseName(rawName);
  if (name === folder.name) return folder;

  await assertNameFree(folder.projectId, folder.parentFolderId, name, folder._id);

  const folders = await foldersCollection();
  try {
    await folders.updateOne({ _id: folder._id }, { $set: { name, updatedAt: new Date() } });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw conflict(ERROR_CODES.CONFLICT, `Ở đây đã có một thư mục tên "${name}"`);
    }
    throw error;
  }
  return { ...folder, name };
}

/**
 * Moves a folder, carrying its subtree with it.
 *
 * The two refusals are the ones that would corrupt the tree: a folder cannot
 * become its own ancestor, and the deepest thing it carries has to still fit
 * under the depth limit once it lands.
 */
export async function moveFolder(
  folder: FolderDocument,
  destination: FolderDocument | null,
): Promise<FolderDocument> {
  const destinationId = destination?._id ?? null;
  if (String(destinationId) === String(folder.parentFolderId)) return folder;

  if (destination) {
    if (destination._id.equals(folder._id)) {
      throw conflict(ERROR_CODES.CONFLICT, "Không thể chuyển một thư mục vào chính nó");
    }
    if (destination.ancestorIds.some((id) => id.equals(folder._id))) {
      throw conflict(
        ERROR_CODES.CONFLICT,
        "Không thể chuyển một thư mục vào thư mục con của chính nó",
      );
    }
  }

  await assertNameFree(folder.projectId, destinationId, folder.name, folder._id);

  const folders = await foldersCollection();
  const descendants = await folders
    .find({ projectId: folder.projectId, ancestorIds: folder._id })
    .toArray();

  const newAncestors = destination ? [...destination.ancestorIds, destination._id] : [];
  const deepest = descendants.reduce(
    (max, child) => Math.max(max, child.ancestorIds.length - folder.ancestorIds.length),
    0,
  );
  if (newAncestors.length + deepest >= MAX_FOLDER_DEPTH) {
    throw conflict(ERROR_CODES.CONFLICT, `Như vậy thư mục sẽ lồng quá ${MAX_FOLDER_DEPTH} cấp.`);
  }

  const now = new Date();
  try {
    await folders.updateOne(
      { _id: folder._id },
      { $set: { parentFolderId: destinationId, ancestorIds: newAncestors, updatedAt: now } },
    );
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw conflict(ERROR_CODES.CONFLICT, `Thư mục đó đã có sẵn một thư mục tên "${folder.name}"`);
    }
    throw error;
  }

  await rewriteDescendants(folders, folder, descendants, newAncestors, now);
  return { ...folder, parentFolderId: destinationId, ancestorIds: newAncestors };
}

/**
 * Rewrites the ancestor chain of everything beneath a folder that just moved.
 *
 * Each descendant keeps the part of its chain below the moved folder and swaps
 * the part above it for the destination's.
 */
async function rewriteDescendants(
  folders: Collection<FolderDocument>,
  moved: FolderDocument,
  descendants: FolderDocument[],
  newAncestors: ObjectId[],
  now: Date,
): Promise<void> {
  const keptFrom = moved.ancestorIds.length;
  await Promise.all(
    descendants.map((child) =>
      folders.updateOne(
        { _id: child._id },
        {
          $set: {
            ancestorIds: [...newAncestors, moved._id, ...child.ancestorIds.slice(keptFrom + 1)],
            updatedAt: now,
          },
        },
      ),
    ),
  );
}

/**
 * Deletes one folder and lifts what it held up to its parent.
 *
 * Deliberately not recursive. Removing a container is a tidying action, and it
 * must never be the thing that destroys a video, so the contents survive one
 * level higher where whoever did it will see them.
 */
export async function deleteFolder(
  folder: FolderDocument,
): Promise<{ movedFolders: number; movedVideos: number }> {
  const folders = await foldersCollection();
  const videos = await videosCollection();
  const now = new Date();

  const children = await folders
    .find({ projectId: folder.projectId, parentFolderId: folder._id })
    .toArray();

  for (const child of children) {
    await liftFolder(folders, child, folder.parentFolderId, folder.ancestorIds, now);
  }

  const moved = await videos.updateMany(
    { projectId: folder.projectId, folderId: folder._id },
    { $set: { folderId: folder.parentFolderId, updatedAt: now } },
  );

  await folders.deleteOne({ _id: folder._id });
  logger.info({ action: "folder.delete", resourceId: idToString(folder._id) });

  return { movedFolders: children.length, movedVideos: moved.modifiedCount };
}

/** Re-parents one folder during a delete, renaming only if the name collides. */
async function liftFolder(
  folders: Collection<FolderDocument>,
  folder: FolderDocument,
  parentFolderId: ObjectId | null,
  parentAncestors: ObjectId[],
  now: Date,
): Promise<void> {
  const descendants = await folders
    .find({ projectId: folder.projectId, ancestorIds: folder._id })
    .toArray();

  // The parent may already hold a folder of this name. Suffixing beats
  // refusing: the delete is already under way, and stopping it half-done would
  // leave the tree in a worse state than a numbered name does.
  const taken = new Set(
    (await folders.find({ projectId: folder.projectId, parentFolderId }).toArray())
      .filter((sibling) => !sibling._id.equals(folder._id))
      .map((sibling) => sibling.name.toLocaleLowerCase()),
  );

  let name = folder.name;
  for (let attempt = 2; taken.has(name.toLocaleLowerCase()) && attempt <= 20; attempt += 1) {
    name = `${folder.name} (${attempt})`;
  }

  await folders.updateOne(
    { _id: folder._id },
    { $set: { parentFolderId, ancestorIds: parentAncestors, name, updatedAt: now } },
  );

  await rewriteDescendants(folders, folder, descendants, parentAncestors, now);
}

export interface ListFoldersInput {
  projectId: ObjectId;
  parentFolderId: ObjectId | null;
  /**
   * Ids of the videos this viewer may see. Counts and sizes come from these
   * alone, so a folder never reports content the viewer cannot open — a client
   * reviewer must not learn internal drafts exist from a number on a folder.
   */
  visibleVideoIds: ObjectId[];
  posterUrlFor: (assetId: ObjectId) => string;
}

/** One level of the tree, each folder summarised by what is under it. */
export async function listFolders(input: ListFoldersInput): Promise<FolderDto[]> {
  const folders = await foldersCollection();
  const level = await folders
    .find({ projectId: input.projectId, parentFolderId: input.parentFolderId })
    .sort({ name: 1 })
    .collation(NAME_COLLATION)
    .toArray();
  if (level.length === 0) return [];

  const all = await folders.find({ projectId: input.projectId }).toArray();
  const subtreeOf = new Map<string, Set<string>>();
  for (const folder of level) {
    const key = idToString(folder._id);
    subtreeOf.set(
      key,
      new Set([
        key,
        ...all
          .filter((f) => f.ancestorIds.some((id) => id.equals(folder._id)))
          .map((f) => idToString(f._id)),
      ]),
    );
  }

  const everyId = [...subtreeOf.values()].flatMap((set) => [...set]).map((id) => new ObjectId(id));
  const videos = await videosCollection();
  const visible = new Set(input.visibleVideoIds.map(idToString));
  const held = (
    await videos
      .find(
        {
          projectId: input.projectId,
          lifecycleStatus: "active",
          folderId: { $in: everyId },
        },
        { projection: { _id: 1, folderId: 1, currentAssetId: 1 } },
      )
      .toArray()
  ).filter((video) => visible.has(idToString(video._id)));

  // One pass over the versions of everything readable, for size and posters.
  const assets = await assetsCollection();
  const versions =
    held.length === 0
      ? []
      : await assets
          .find(
            { videoId: { $in: held.map((video) => video._id) }, status: { $ne: "deleted" } },
            { projection: { _id: 1, videoId: 1, byteSize: 1, posterKey: 1 } },
          )
          .toArray();

  const bytesByVideo = new Map<string, number>();
  const withPoster = new Set<string>();
  for (const version of versions) {
    const key = idToString((version as unknown as { videoId: ObjectId }).videoId);
    bytesByVideo.set(key, (bytesByVideo.get(key) ?? 0) + (version.byteSize ?? 0));
    if (version.posterKey != null) withPoster.add(idToString(version._id));
  }

  return level.map((folder) => {
    const subtree = subtreeOf.get(idToString(folder._id)) ?? new Set<string>();
    const mine = held.filter(
      (video) => video.folderId != null && subtree.has(idToString(video.folderId)),
    );

    const posters: string[] = [];
    for (const video of mine) {
      if (posters.length === 4) break;
      const assetId = video.currentAssetId;
      if (assetId && withPoster.has(idToString(assetId))) posters.push(input.posterUrlFor(assetId));
    }

    return {
      id: idToString(folder._id),
      projectId: idToString(folder.projectId),
      parentFolderId: folder.parentFolderId ? idToString(folder.parentFolderId) : null,
      name: folder.name,
      ancestorIds: folder.ancestorIds.map(idToString),
      itemCount:
        all.filter((f) => f.parentFolderId?.equals(folder._id)).length +
        mine.filter((video) => video.folderId?.equals(folder._id)).length,
      byteSize: mine.reduce(
        (sum, video) => sum + (bytesByVideo.get(idToString(video._id)) ?? 0),
        0,
      ),
      previewPosterUrls: posters,
      createdAt: folder.createdAt.toISOString(),
      updatedAt: folder.updatedAt.toISOString(),
    };
  });
}

/** The path from the project root down to this folder, outermost first. */
export async function breadcrumbFor(folder: FolderDocument | null): Promise<BreadcrumbDto[]> {
  if (!folder) return [];
  const folders = await foldersCollection();
  const ancestors =
    folder.ancestorIds.length === 0
      ? []
      : await folders.find({ _id: { $in: folder.ancestorIds } }).toArray();

  const byId = new Map(ancestors.map((f) => [idToString(f._id), f]));
  const chain = folder.ancestorIds
    .map((id) => byId.get(idToString(id)))
    .filter((f): f is FolderDocument => f != null);

  return [...chain, folder].map((f) => ({ id: idToString(f._id), name: f.name }));
}

/** Every folder in the project, flattened in the order a tree reads. */
export async function folderTree(projectId: ObjectId): Promise<FolderDocument[]> {
  const folders = await foldersCollection();
  const all = await folders
    .find({ projectId })
    .sort({ name: 1 })
    .collation(NAME_COLLATION)
    .toArray();

  const byParent = new Map<string, FolderDocument[]>();
  for (const folder of all) {
    const key = folder.parentFolderId ? idToString(folder.parentFolderId) : "root";
    byParent.set(key, [...(byParent.get(key) ?? []), folder]);
  }

  const ordered: FolderDocument[] = [];
  const walk = (key: string) => {
    for (const folder of byParent.get(key) ?? []) {
      ordered.push(folder);
      walk(idToString(folder._id));
    }
  };
  walk("root");
  return ordered;
}

/** Moves videos into a folder, or back to the root when destination is null. */
export async function moveVideos(
  projectId: ObjectId,
  videoIds: ObjectId[],
  destination: FolderDocument | null,
): Promise<number> {
  if (videoIds.length === 0) return 0;
  const videos = await videosCollection();
  const filter: Filter<VideoDocument> = {
    projectId,
    _id: { $in: videoIds },
    lifecycleStatus: "active",
  };
  const result = await videos.updateMany(filter, {
    $set: { folderId: destination?._id ?? null, updatedAt: new Date() },
  });
  return result.modifiedCount;
}
