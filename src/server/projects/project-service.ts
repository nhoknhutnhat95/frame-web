import "server-only";
import { NAME_COLLATION } from "@/server/db/collation";
import { ObjectId, type Filter } from "mongodb";
import { LIST_PAGE_SIZE } from "@/lib/constants";
import { conflict, ERROR_CODES, notFound } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  assetsCollection,
  commentsCollection,
  projectMembersCollection,
  projectsCollection,
  shareLinksCollection,
  uploadSessionsCollection,
  type ProjectDocument,
} from "@/server/db/collections";
import { idToString, serializeProject } from "@/server/db/serialize";
import { unionProjectCapabilities } from "@/server/permissions/role-definitions";
import { projectRolesIn } from "@/server/permissions/permission-service";
import {
  cursorFilter,
  decodeCursor,
  encodeCursor,
  sortSpec,
  type CursorField,
} from "@/server/db/cursor";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { clientAccountIds } from "@/server/db/users";
import { assertReviewersAreMembers } from "@/server/projects/reviewer-assignment";
import type { ProjectSort, ProjectStatus } from "@/schemas/project";
import type { PaginatedDto, ProjectDto } from "@/types/dto";

/**
 * Project reads and writes. Callers must already have authorised the action --
 * this layer trusts the ObjectIds it is handed.
 */

const SORT_FIELDS: Record<ProjectSort, CursorField> = {
  "name-asc": { field: "name", direction: 1, byName: true },
  "name-desc": { field: "name", direction: -1, byName: true },
  "updated-desc": { field: "updatedAt", direction: -1 },
  "updated-asc": { field: "updatedAt", direction: 1 },
};

export interface ListProjectsInput {
  /**
   * Projects the viewer may open.
   *
   * Required rather than optional: a caller that forgets this would leak
   * names, descriptions and cover frames to someone with no role in the
   * project. It used to accept "all" for a workspace administrator; nobody
   * holds every project at once now, so the list is the whole answer.
   */
  visibleProjectIds: ObjectId[];
  /** Who is looking, so each row can say what they may do to it. */
  viewerId?: string;
  status?: ProjectStatus;
  sort?: ProjectSort;
  limit?: number;
  cursor?: string;
}

/**
 * Counts assets per project in one aggregation rather than N queries, and
 * picks the most recent ready asset as the cover when none is pinned.
 */
async function decorateProjects(
  projects: ProjectDocument[],
  viewerId?: string,
): Promise<ProjectDto[]> {
  if (projects.length === 0) return [];

  const assets = await assetsCollection();
  const projectIds = projects.map((project) => project._id);

  const stats = await assets
    .aggregate<{ _id: ObjectId; count: number; coverId: ObjectId | null }>([
      { $match: { projectId: { $in: projectIds }, status: { $ne: "deleted" } } },
      { $sort: { updatedAt: -1 } },
      {
        $group: {
          _id: "$projectId",
          count: { $sum: 1 },
          coverId: {
            $first: {
              $cond: [{ $ne: ["$posterKey", null] }, "$_id", null],
            },
          },
        },
      },
    ])
    .toArray();

  const statById = new Map(stats.map((stat) => [stat._id.toHexString(), stat]));
  // Whose projects these are, which says who else may open them (D160). The
  // label saying so is for the team, who would otherwise wonder why they can
  // see it: a client is not shown it, on their own projects or on another
  // client's they were invited to (D161). That turns on who is looking, so a
  // caller that does not say gets no label, as it gets no edit or delete.
  const clients = new Set(viewerId ? await clientAccountIds() : []);
  const toTheTeam = viewerId ? !clients.has(viewerId) : false;

  // What this person may do here. It is a per-project answer: the workspace
  // role that used to settle it for every project at once is gone, so a single
  // flag on the screen would be wrong for all but one of the rows. Read the way
  // the project's own routes read it, so an administrator of the installation
  // may rename and delete every project here, member or not (D147).
  const canByProject = new Map<string, { edit: boolean; remove: boolean }>();
  if (viewerId) {
    for (const [key, roles] of await projectRolesIn(projectIds, viewerId)) {
      const capabilities = unionProjectCapabilities(roles);
      canByProject.set(key, {
        edit: capabilities.has("project.update"),
        remove: capabilities.has("project.delete"),
      });
    }
  }

  return projects.map((project) => {
    const key = project._id.toHexString();
    const stat = statById.get(key);
    const may = canByProject.get(key);
    return serializeProject(project, {
      assetCount: stat?.count ?? 0,
      coverAssetId: project.coverAssetId ?? stat?.coverId ?? null,
      canEdit: may?.edit ?? false,
      canDelete: may?.remove ?? false,
      isClientProject: toTheTeam && clients.has(project.createdBy),
    });
  });
}

export async function listProjects(input: ListProjectsInput): Promise<PaginatedDto<ProjectDto>> {
  if (input.visibleProjectIds.length === 0) {
    return { items: [], nextCursor: null };
  }

  const projects = await projectsCollection();
  const limit = Math.min(input.limit ?? LIST_PAGE_SIZE, 100);
  const sortField = SORT_FIELDS[input.sort ?? "updated-desc"];
  const cursor = decodeCursor(input.cursor);

  const filter: Filter<ProjectDocument> = {
    _id: { $in: input.visibleProjectIds },
    ...(input.status ? { status: input.status } : {}),
    ...cursorFilter<ProjectDocument>(cursor, sortField),
  };

  // Fetch one extra row to tell whether another page exists.
  // Sorted by name, it is sorted in the app's alphabet — the same one the
  // asset board uses, so the two screens do not disagree about where `Ánh`
  // goes. On the whole query, because the keyset filter compares names too.
  const found = projects
    .find(filter)
    .sort(sortSpec(sortField))
    .limit(limit + 1);
  const documents = await (sortField.byName ? found.collation(NAME_COLLATION) : found).toArray();

  const hasMore = documents.length > limit;
  const page = hasMore ? documents.slice(0, limit) : documents;
  const last = page[page.length - 1];

  return {
    items: await decorateProjects(page, input.viewerId),
    nextCursor:
      hasMore && last
        ? encodeCursor(sortField.field === "name" ? last.name : last.updatedAt, last._id)
        : null,
  };
}

export async function getProjectDto(project: ProjectDocument): Promise<ProjectDto> {
  const [dto] = await decorateProjects([project]);
  return dto;
}

export interface CreateProjectInput {
  name: string;
  description: string;
  accent: ProjectDocument["accent"];
  createdBy: string;
}

export async function createProject(input: CreateProjectInput): Promise<ProjectDto> {
  const projects = await projectsCollection();
  const now = new Date();

  const document: ProjectDocument = {
    _id: new ObjectId(),
    name: input.name,
    description: input.description,
    status: "active",
    accent: input.accent,
    coverAssetId: null,
    defaultInternalReviewerIds: [],
    defaultClientReviewerIds: [],
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
  };

  await projects.insertOne(document);

  // Whoever creates a project administers it. Without this the project has no
  // members at all: only workspace admins can reach it, because they bypass
  // project membership, and everyone else gets a 404 on a project they can
  // see listed. Nobody would think to add themselves to their own project.
  const members = await projectMembersCollection();
  await members.insertOne({
    _id: new ObjectId(),
    projectId: document._id,
    userId: input.createdBy,
    roles: ["project_admin"],
    status: "active",
    invitedBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
  });

  logger.info({
    action: "project.create",
    resourceId: idToString(document._id),
    userId: input.createdBy,
  });

  // Never labelled a client's (D161): the one reading this made it, and is
  // either a client, who is not shown the label, or somebody whose project is
  // not a client's.
  return serializeProject(document, { assetCount: 0 });
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  accent?: ProjectDocument["accent"];
  status?: ProjectStatus;
  defaultInternalReviewerIds?: string[];
  defaultClientReviewerIds?: string[];
}

export async function updateProject(
  projectId: ObjectId,
  changes: UpdateProjectInput,
  actorId: string,
): Promise<ProjectDto> {
  const projects = await projectsCollection();
  const now = new Date();

  const update: Record<string, unknown> = { updatedAt: now };
  if (changes.name !== undefined) update.name = changes.name;
  if (changes.description !== undefined) update.description = changes.description;
  if (changes.accent !== undefined) update.accent = changes.accent;
  if (changes.status !== undefined) {
    update.status = changes.status;
    update.archivedAt = changes.status === "archived" ? now : null;
  }

  // A default that names someone who cannot review would silently produce
  // videos with no reachable reviewer, so it is validated like a real one.
  if (changes.defaultInternalReviewerIds !== undefined) {
    await assertReviewersAreMembers(
      projectId,
      changes.defaultInternalReviewerIds,
      "internal_reviewer",
    );
    update.defaultInternalReviewerIds = [...new Set(changes.defaultInternalReviewerIds)];
  }
  if (changes.defaultClientReviewerIds !== undefined) {
    await assertReviewersAreMembers(projectId, changes.defaultClientReviewerIds, "client_reviewer");
    update.defaultClientReviewerIds = [...new Set(changes.defaultClientReviewerIds)];
  }

  const result = await projects.findOneAndUpdate(
    { _id: projectId },
    { $set: update },
    { returnDocument: "after" },
  );
  if (!result) throw notFound(ERROR_CODES.PROJECT_NOT_FOUND, "Không tìm thấy dự án");

  logger.info({
    action: "project.update",
    resourceId: idToString(projectId),
    userId: actorId,
    fields: Object.keys(changes).join(","),
  });

  return getProjectDto(result);
}

/**
 * Hard delete. Removes every dependent record and the media directory of each
 * asset. A filesystem failure is logged rather than thrown -- the database is
 * already consistent, and `reconcile:storage` sweeps up orphaned directories.
 */
export async function deleteProjectCascade(
  project: ProjectDocument,
  actorId: string,
): Promise<void> {
  const [assets, comments, shareLinks, uploads, projects] = await Promise.all([
    assetsCollection(),
    commentsCollection(),
    shareLinksCollection(),
    uploadSessionsCollection(),
    projectsCollection(),
  ]);

  const projectAssets = await assets
    .find({ projectId: project._id }, { projection: { _id: 1 } })
    .toArray();

  await Promise.all([
    comments.deleteMany({ projectId: project._id }),
    shareLinks.deleteMany({ projectId: project._id }),
    uploads.deleteMany({ projectId: project._id }),
  ]);
  await assets.deleteMany({ projectId: project._id });
  await projects.deleteOne({ _id: project._id });

  const storage = getMediaStorage();
  for (const asset of projectAssets) {
    try {
      await storage.deleteAssetDirectory({
        projectId: idToString(project._id),
        assetId: idToString(asset._id),
      });
    } catch (error) {
      logger.warn({
        action: "project.delete.storage",
        resourceId: idToString(asset._id),
        resultCode: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  logger.info({
    action: "project.delete",
    resourceId: idToString(project._id),
    userId: actorId,
    assetCount: projectAssets.length,
  });
}

/**
 * How many assets a project holds.
 *
 * The delete confirmation names the number out loud, and it has to be the real
 * one: a page of videos is not the count, and "delete 20 assets" in front of a
 * project holding two hundred is a worse lie than saying nothing.
 */
export async function assetCountFor(projectId: ObjectId): Promise<number> {
  const assets = await assetsCollection();
  return assets.countDocuments({ projectId, status: { $ne: "deleted" } });
}

/** Guards the archive toggle so an already-archived project is not re-stamped. */
export function assertStatusTransition(current: ProjectStatus, next: ProjectStatus): void {
  if (current === next) {
    throw conflict(
      ERROR_CODES.CONFLICT,
      next === "archived" ? "Dự án đã được lưu trữ rồi" : "Dự án đang chạy rồi",
    );
  }
}
