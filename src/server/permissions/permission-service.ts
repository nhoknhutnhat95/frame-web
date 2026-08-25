import "server-only";
import { ObjectId } from "mongodb";
import { badRequest, ERROR_CODES, forbidden, notFound, AppError } from "@/lib/errors";
import {
  assetsCollection,
  projectMembersCollection,
  projectsCollection,
  videosCollection,
  workspaceMembersCollection,
  workspacesCollection,
  type ProjectDocument,
  type ProjectRole,
  type VideoDocument,
  type VideoVersionFields,
  type WorkspaceDocument,
  type WorkspaceRole,
} from "@/server/db/collections";
import { requireSession, type SessionUser } from "@/server/auth/session";
import {
  capabilitiesForWorkspaceRole,
  isClientOnly,
  isWorkspaceAdminRole,
  unionProjectCapabilities,
  type Capability,
} from "@/server/permissions/role-definitions";
import { isClientVisibleStatus } from "@/server/workflow/transition-policy";

/**
 * Resolves what a user may do, from stored membership only.
 *
 * Every entry point re-derives the workspace and project from the record being
 * acted on rather than trusting ids in the request, which is what stops one
 * tenant reaching another's content by guessing an id. A user who is not a
 * member gets 404 rather than 403, so ids stay unguessable.
 */

export function toObjectId(value: string, label = "id"): ObjectId {
  if (!ObjectId.isValid(value)) throw badRequest(`Invalid ${label}`);
  return new ObjectId(value);
}

export interface ProjectContext {
  user: SessionUser;
  workspace: WorkspaceDocument;
  project: ProjectDocument;
  workspaceRole: WorkspaceRole;
  projectRoles: ProjectRole[];
  capabilities: Set<Capability>;
  /** True when the only project role held is client_reviewer. */
  isClientReviewerOnly: boolean;
  isWorkspaceAdmin: boolean;
}

export interface WorkspaceContext {
  user: SessionUser;
  workspace: WorkspaceDocument;
  workspaceRole: WorkspaceRole;
  capabilities: Set<Capability>;
  isWorkspaceAdmin: boolean;
}

async function loadWorkspaceRole(
  workspaceId: ObjectId,
  userId: string,
): Promise<WorkspaceRole | null> {
  const members = await workspaceMembersCollection();
  const membership = await members.findOne({ workspaceId, userId }, { projection: { role: 1 } });
  return membership?.role ?? null;
}

async function loadProjectRoles(projectId: ObjectId, userId: string): Promise<ProjectRole[]> {
  const members = await projectMembersCollection();
  const membership = await members.findOne(
    { projectId, userId, status: "active" },
    { projection: { roles: 1 } },
  );
  return membership?.roles ?? [];
}

export async function requireWorkspaceContext(
  workspaceId: string | ObjectId,
): Promise<WorkspaceContext> {
  const user = await requireSession();
  const id =
    typeof workspaceId === "string" ? toObjectId(workspaceId, "workspace id") : workspaceId;

  const workspaces = await workspacesCollection();
  const workspace = await workspaces.findOne({ _id: id });
  if (!workspace) throw notFound(ERROR_CODES.WORKSPACE_NOT_FOUND, "Workspace not found");

  const workspaceRole = await loadWorkspaceRole(id, user.id);
  if (!workspaceRole) throw notFound(ERROR_CODES.WORKSPACE_NOT_FOUND, "Workspace not found");

  return {
    user,
    workspace,
    workspaceRole,
    capabilities: capabilitiesForWorkspaceRole(workspaceRole),
    isWorkspaceAdmin: isWorkspaceAdminRole(workspaceRole),
  };
}

export async function requireWorkspaceContextBySlug(slug: string): Promise<WorkspaceContext> {
  const workspaces = await workspacesCollection();
  const workspace = await workspaces.findOne({ slug });
  if (!workspace) throw notFound(ERROR_CODES.WORKSPACE_NOT_FOUND, "Workspace not found");
  return requireWorkspaceContext(workspace._id);
}

/**
 * Builds the effective capability set for a project.
 *
 * A workspace owner or admin gets the workspace capability set outright; nobody
 * has to duplicate them into `project_members` for every project. Everyone else
 * gets the union of their project roles.
 */
export async function requireProjectContext(projectId: string | ObjectId): Promise<ProjectContext> {
  const user = await requireSession();
  const id = typeof projectId === "string" ? toObjectId(projectId, "project id") : projectId;

  const projects = await projectsCollection();
  const project = await projects.findOne({ _id: id });
  if (!project) throw notFound(ERROR_CODES.PROJECT_NOT_FOUND, "Project not found");

  const workspaces = await workspacesCollection();
  const workspace = await workspaces.findOne({ _id: project.workspaceId });
  if (!workspace) throw notFound(ERROR_CODES.WORKSPACE_NOT_FOUND, "Workspace not found");

  const workspaceRole = await loadWorkspaceRole(project.workspaceId, user.id);
  if (!workspaceRole) throw notFound(ERROR_CODES.PROJECT_NOT_FOUND, "Project not found");

  const projectRoles = await loadProjectRoles(id, user.id);
  const isAdmin = isWorkspaceAdminRole(workspaceRole);

  // A workspace member with no project role cannot see the project at all.
  if (!isAdmin && projectRoles.length === 0) {
    throw notFound(ERROR_CODES.PROJECT_NOT_FOUND, "Project not found");
  }

  const capabilities = isAdmin
    ? capabilitiesForWorkspaceRole(workspaceRole)
    : unionProjectCapabilities(projectRoles);

  return {
    user,
    workspace,
    project,
    workspaceRole,
    projectRoles,
    capabilities,
    // An admin is never treated as client-only, whatever project roles they hold.
    isClientReviewerOnly: !isAdmin && isClientOnly(projectRoles),
    isWorkspaceAdmin: isAdmin,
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
    throw forbidden(message ?? "You do not have permission to do that");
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

export async function requireWorkspaceCapability(
  workspaceId: string | ObjectId,
  capability: Capability,
): Promise<WorkspaceContext> {
  const context = await requireWorkspaceContext(workspaceId);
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
  if (!video) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Video not found");

  // Hide the video behind the same 404 the project would give.
  const context = await hideBehindNotFound(
    () => requireProjectContext(video.projectId),
    ERROR_CODES.ASSET_NOT_FOUND,
    "Video not found",
  );

  if (capability) assertCan(context, capability);

  // A client-only member may open a video once its current version has reached
  // them, and not before. The project listing already applies this rule, so
  // without it here the two disagree: the video is absent from their project
  // and readable in full by id — title, workflow status, who it is waiting on,
  // how long it runs. The refusal is a 404 rather than a 403 so that asking
  // does not confirm the draft exists.
  if (context.isClientReviewerOnly && !(await isVideoClientVisible(video))) {
    throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Video not found");
  }

  return { ...context, video };
}

/** Whether a video's current version has passed internal review. */
async function isVideoClientVisible(video: VideoDocument): Promise<boolean> {
  if (!video.currentAssetId) return false;

  const assets = await assetsCollection();
  const current = await assets.findOne(
    { _id: video.currentAssetId },
    { projection: { workflowStatus: 1 } },
  );

  const status = (current as Partial<VideoVersionFields> | null)?.workflowStatus;
  // No status at all predates the Phase 2 migration, and is not client-visible
  // until the migration has classified it.
  return status != null && isClientVisibleStatus(status);
}

/** Projects the signed-in user can open, for listings and pickers. */
export async function listAccessibleProjectIds(
  workspaceId: ObjectId,
  userId: string,
  workspaceRole: WorkspaceRole,
): Promise<ObjectId[] | "all"> {
  if (isWorkspaceAdminRole(workspaceRole)) return "all";

  const members = await projectMembersCollection();
  const memberships = await members
    .find({ workspaceId, userId, status: "active" }, { projection: { projectId: 1 } })
    .toArray();
  return memberships.map((membership) => membership.projectId);
}

/**
 * Ids of the projects where the user is *only* a client reviewer. Used to strip
 * internal data out of cross-project listings such as search and activity.
 */
export async function listClientOnlyProjectIds(
  workspaceId: ObjectId,
  userId: string,
  workspaceRole: WorkspaceRole,
): Promise<Set<string>> {
  if (isWorkspaceAdminRole(workspaceRole)) return new Set();

  const members = await projectMembersCollection();
  const memberships = await members
    .find({ workspaceId, userId, status: "active" }, { projection: { projectId: 1, roles: 1 } })
    .toArray();

  return new Set(
    memberships
      .filter((membership) => isClientOnly(membership.roles))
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
