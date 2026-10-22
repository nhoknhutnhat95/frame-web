import "server-only";
import { ObjectId } from "mongodb";
import { badRequest, ERROR_CODES, forbidden, notFound, AppError } from "@/lib/errors";
import {
  assetsCollection,
  projectMembersCollection,
  projectsCollection,
  videosCollection,
  type ProjectDocument,
  type ProjectRole,
  type VideoDocument,
  type VideoVersionFields,
} from "@/server/db/collections";
import { requireSession, type SessionUser } from "@/server/auth/session";
import { isAdmin as administersInstallation } from "@/server/admin/admin-role";
import {
  isClientOnly,
  unionProjectCapabilities,
  type Capability,
} from "@/server/permissions/role-definitions";
import { hasReachedClient } from "@/server/workflow/transition-policy";

/**
 * Resolves what a user may do, from stored membership only.
 *
 * Every entry point re-derives the workspace and project from the record being
 * acted on rather than trusting ids in the request, which is what stops one
 * tenant reaching another's content by guessing an id. A user who is not a
 * member gets 404 rather than 403, so ids stay unguessable.
 */

export function toObjectId(value: string, label = "id"): ObjectId {
  if (!ObjectId.isValid(value)) throw badRequest(`${label} không hợp lệ`);
  return new ObjectId(value);
}

export interface ProjectContext {
  user: SessionUser;
  project: ProjectDocument;
  projectRoles: ProjectRole[];
  capabilities: Set<Capability>;
  /** True when the only project role held is client_reviewer. */
  isClientReviewerOnly: boolean;
  /** Whoever runs this project. There is no tier above it. */
  isProjectAdmin: boolean;
}

async function loadProjectRoles(projectId: ObjectId, userId: string): Promise<ProjectRole[]> {
  const members = await projectMembersCollection();
  const membership = await members.findOne(
    { projectId, userId, status: "active" },
    { projection: { roles: 1 } },
  );
  return membership?.roles ?? [];
}

/**
 * The roles somebody holds in a project, as every check reads them.
 *
 * An administrator of the installation runs every project in it, without
 * being written into each one: the project's admin role is added to whatever
 * they hold there, member or not. That is the one tier above a project role,
 * and it is what makes creating an account and then putting somebody into a
 * project a thing anybody can do at all.
 *
 * Written once. The single-project answer and every list below come through
 * here, so a list cannot offer less than the project itself allows — the
 * projects page once hid an administrator's own menu on every project they
 * had not been added to (D147).
 */
function effectiveRoles(
  projectRoles: readonly ProjectRole[],
  administersEverything: boolean,
): ProjectRole[] {
  return administersEverything
    ? [...new Set<ProjectRole>([...projectRoles, "project_admin"])]
    : [...projectRoles];
}

/**
 * What somebody holds in a project, read without a request of theirs.
 *
 * The same answer `requireProjectContext` gives, for code acting on a person's
 * behalf after the fact — the upload pipeline submitting a version as whoever
 * uploaded it, once the file has been processed.
 */
export async function projectRolesOf(
  projectId: ObjectId,
  userId: string,
): Promise<{ roles: ProjectRole[]; isProjectAdmin: boolean }> {
  const projectRoles = await loadProjectRoles(projectId, userId);
  const roles = effectiveRoles(projectRoles, await administersInstallation(userId));
  return { roles, isProjectAdmin: roles.includes("project_admin") };
}

/**
 * What somebody holds in each of several projects, for a list of them.
 *
 * `projectRolesOf` for a whole page of projects in two queries, keyed by the
 * project's id. A project they hold nothing in maps to an empty list.
 */
export async function projectRolesIn(
  projectIds: readonly ObjectId[],
  userId: string,
): Promise<Map<string, ProjectRole[]>> {
  const members = await projectMembersCollection();
  const [memberships, administersEverything] = await Promise.all([
    members
      .find(
        { projectId: { $in: [...projectIds] }, userId, status: "active" },
        { projection: { projectId: 1, roles: 1 } },
      )
      .toArray(),
    administersInstallation(userId),
  ]);
  const own = new Map(
    memberships.map((membership) => [membership.projectId.toHexString(), membership.roles]),
  );

  return new Map(
    projectIds.map((projectId) => {
      const key = projectId.toHexString();
      return [key, effectiveRoles(own.get(key) ?? [], administersEverything)];
    }),
  );
}

/**
 * Builds the effective capability set for a project.
 *
 * Membership of the project is the whole of it. There used to be a workspace
 * above this, whose admins were granted every project inside it without
 * appearing in `project_members`; with the project as the top of the tree, a
 * person either belongs to it or cannot see it.
 */
export async function requireProjectContext(projectId: string | ObjectId): Promise<ProjectContext> {
  const user = await requireSession();
  const id = typeof projectId === "string" ? toObjectId(projectId, "project id") : projectId;

  const projects = await projectsCollection();
  const project = await projects.findOne({ _id: id });
  if (!project) throw notFound(ERROR_CODES.PROJECT_NOT_FOUND, "Không tìm thấy dự án");

  const { roles, isProjectAdmin: isAdmin } = await projectRolesOf(id, user.id);

  // Not a member, so it reads exactly like a project that is not there.
  if (roles.length === 0) {
    throw notFound(ERROR_CODES.PROJECT_NOT_FOUND, "Không tìm thấy dự án");
  }

  return {
    user,
    project,
    projectRoles: roles,
    capabilities: unionProjectCapabilities(roles),
    // An admin is never treated as client-only, whatever else they hold.
    isClientReviewerOnly: !isAdmin && isClientOnly(roles),
    isProjectAdmin: isAdmin,
  };
}

export function can(context: { capabilities: Set<Capability> }, capability: Capability): boolean {
  return context.capabilities.has(capability);
}

export function assertCan(
  context: { capabilities: Set<Capability> },
  capability: Capability,
  message?: string,
): void {
  if (!context.capabilities.has(capability)) {
    throw forbidden(message ?? "Bạn không có quyền làm việc đó");
  }
}

export async function requireProjectCapability(
  projectId: string | ObjectId,
  capability: Capability,
): Promise<ProjectContext> {
  const context = await requireProjectContext(projectId);
  assertCan(context, capability);
  return context;
}

export interface VideoContext extends ProjectContext {
  video: VideoDocument;
}

export async function requireVideoContext(
  videoId: string | ObjectId,
  capability?: Capability,
): Promise<VideoContext> {
  const id = typeof videoId === "string" ? toObjectId(videoId, "video id") : videoId;

  const videos = await videosCollection();
  const video = await videos.findOne({ _id: id, lifecycleStatus: { $ne: "deleted" } });
  if (!video) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

  // Hide the video behind the same 404 the project would give.
  const context = await hideBehindNotFound(
    () => requireProjectContext(video.projectId),
    ERROR_CODES.ASSET_NOT_FOUND,
    "Không tìm thấy nội dung",
  );

  if (capability) assertCan(context, capability);

  // A client-only member may open a video once its current version has reached
  // them, and not before. The project listing already applies this rule, so
  // without it here the two disagree: the video is absent from their project
  // and readable in full by id — title, workflow status, who it is waiting on,
  // how long it runs. The refusal is a 404 rather than a 403 so that asking
  // does not confirm the draft exists.
  if (context.isClientReviewerOnly && !(await isVideoClientVisible(video))) {
    throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");
  }

  return { ...context, video };
}

/** Whether a video's current version has passed internal review. */
async function isVideoClientVisible(video: VideoDocument): Promise<boolean> {
  // Any version that reached them, not only the newest: while a newer one is
  // with the team, the one they asked changes on is still theirs (D148).
  const assets = await assetsCollection();
  const versions = await assets
    .find(
      { videoId: video._id, status: { $ne: "deleted" } },
      { projection: { workflowStatus: 1, clientSubmittedAt: 1 } },
    )
    .toArray();

  return versions.some((row) => {
    const version = row as Partial<VideoVersionFields>;
    // No status at all predates the Phase 2 migration, and is not
    // client-visible until the migration has classified it.
    return (
      version.workflowStatus != null &&
      hasReachedClient({
        workflowStatus: version.workflowStatus,
        clientSubmittedAt: version.clientSubmittedAt ?? null,
      })
    );
  });
}

/**
 * Projects the signed-in user can open, for listings and pickers.
 *
 * Always a list now. It used to answer "all" for a workspace administrator,
 * and there is no longer anyone who holds every project at once.
 */
export async function listAccessibleProjectIds(userId: string): Promise<ObjectId[]> {
  // An administrator of the installation can open every project in it.
  if (await administersInstallation(userId)) {
    const projects = await projectsCollection();
    return (await projects.find({}, { projection: { _id: 1 } }).toArray()).map((row) => row._id);
  }

  const members = await projectMembersCollection();
  const memberships = await members
    .find({ userId, status: "active" }, { projection: { projectId: 1 } })
    .toArray();
  return memberships.map((membership) => membership.projectId);
}

/**
 * Projects where this person may do one particular thing.
 *
 * The rail's upload target list asked a workspace-wide capability before, and
 * there is no longer anywhere to ask it: the answer differs per project, so a
 * single yes or no would either offer a project that refuses the upload or
 * hide one that would have taken it.
 */
export async function listProjectIdsWithCapability(
  userId: string,
  capability: Capability,
): Promise<ObjectId[]> {
  const members = await projectMembersCollection();
  const [memberships, administersEverything] = await Promise.all([
    members
      .find({ userId, status: "active" }, { projection: { projectId: 1, roles: 1 } })
      .toArray(),
    administersInstallation(userId),
  ]);
  const own = new Map(
    memberships.map((membership) => [membership.projectId.toHexString(), membership.roles]),
  );

  // Every project for an administrator of the installation, member or not:
  // they hold the project's admin role in each (D147).
  const candidates = administersEverything
    ? (await (await projectsCollection()).find({}, { projection: { _id: 1 } }).toArray()).map(
        (project) => project._id,
      )
    : memberships.map((membership) => membership.projectId);

  return candidates.filter((projectId) =>
    unionProjectCapabilities(
      effectiveRoles(own.get(projectId.toHexString()) ?? [], administersEverything),
    ).has(capability),
  );
}

/**
 * The other way round: everyone in one project who may do one thing.
 *
 * Membership rows only, so an administrator of the installation is not counted
 * here. They can act in every project without being written into any of them,
 * and a notification to every admin about every submission in every project is
 * not what that tier is for.
 */
export async function listMemberIdsWithCapability(
  projectId: ObjectId,
  capability: Capability,
): Promise<string[]> {
  const members = await projectMembersCollection();
  const memberships = await members
    .find({ projectId, status: "active" }, { projection: { userId: 1, roles: 1 } })
    .toArray();

  return memberships
    .filter((membership) => unionProjectCapabilities(membership.roles).has(capability))
    .map((membership) => membership.userId);
}

/** Ids of the active members who hold one role here, whatever else they hold. */
export async function listMemberIdsWithRole(
  projectId: ObjectId,
  role: ProjectRole,
): Promise<string[]> {
  const members = await projectMembersCollection();
  const memberships = await members
    .find({ projectId, status: "active", roles: role }, { projection: { userId: 1 } })
    .toArray();
  return memberships.map((membership) => membership.userId);
}

/**
 * Ids of the projects where the user is *only* a client reviewer. Used to strip
 * internal data out of cross-project listings such as search and activity.
 */
export async function listClientOnlyProjectIds(userId: string): Promise<Set<string>> {
  const members = await projectMembersCollection();
  const [memberships, administersEverything] = await Promise.all([
    members
      .find({ userId, status: "active" }, { projection: { projectId: 1, roles: 1 } })
      .toArray(),
    administersInstallation(userId),
  ]);

  // Never an administrator of the installation, whatever they were added as:
  // the project's admin role they hold everywhere is not a client's (D147).
  return new Set(
    memberships
      .filter((membership) => isClientOnly(effectiveRoles(membership.roles, administersEverything)))
      .map((membership) => membership.projectId.toHexString()),
  );
}

/**
 * Hides "not yours" behind the same answer as "not there".
 *
 * A video in another tenant must look exactly like one that does not exist, or
 * the difference between 403 and 404 becomes a way to enumerate ids. Only the
 * authorization answers are folded together though: a `.catch()` that swallowed
 * everything would also turn "you are not signed in" into "not found", which
 * strands somebody at a dead end instead of sending them to sign in, and would
 * report a database outage as a missing video.
 */
export async function hideBehindNotFound<T>(
  load: () => Promise<T>,
  code: (typeof ERROR_CODES)[keyof typeof ERROR_CODES],
  message: string,
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (error instanceof AppError && (error.status === 403 || error.status === 404)) {
      throw notFound(code, message);
    }
    throw error;
  }
}
