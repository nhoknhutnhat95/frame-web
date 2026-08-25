import "server-only";
import { ObjectId } from "mongodb";
import { ERROR_CODES, notFound } from "@/lib/errors";
import {
  assetsCollection,
  projectsCollection,
  workspaceMembersCollection,
  workspacesCollection,
  type AssetDocument,
  type AssetVersionDocument,
  type ProjectDocument,
  type WorkspaceDocument,
  type WorkspaceRole,
} from "@/server/db/collections";
import { requireSession, type SessionUser } from "@/server/auth/session";
import {
  assertCan,
  hideBehindNotFound,
  listAccessibleProjectIds,
  requireProjectContext,
  requireWorkspaceContext,
  requireWorkspaceContextBySlug,
  toObjectId,
  type ProjectContext,
} from "@/server/permissions/permission-service";
import type { Capability } from "@/server/permissions/role-definitions";
import { isClientVisibleStatus } from "@/server/workflow/transition-policy";

/**
 * Resource-shaped authorization entry points.
 *
 * These are the doors the routes and pages knock on; the decisions themselves
 * come from `permission-service.ts`, so there is exactly one permission model
 * in the codebase rather than an MVP one and a Phase 2 one drifting apart.
 */

export { toObjectId };

export interface WorkspaceAccess {
  user: SessionUser;
  workspace: WorkspaceDocument;
  role: WorkspaceRole;
  capabilities: Set<Capability>;
}

export interface ProjectAccess extends ProjectContext {
  /** Alias kept so existing call sites read naturally. */
  role: WorkspaceRole;
}

export interface AssetAccess extends ProjectAccess {
  asset: AssetDocument;
}

function withRoleAlias(context: ProjectContext): ProjectAccess {
  return { ...context, role: context.workspaceRole };
}

export async function requireWorkspaceMember(
  workspaceId: string | ObjectId,
): Promise<WorkspaceAccess> {
  const context = await requireWorkspaceContext(workspaceId);
  return {
    user: context.user,
    workspace: context.workspace,
    role: context.workspaceRole,
    capabilities: context.capabilities,
  };
}

export async function requireWorkspaceBySlug(slug: string): Promise<WorkspaceAccess> {
  const context = await requireWorkspaceContextBySlug(slug);
  return {
    user: context.user,
    workspace: context.workspace,
    role: context.workspaceRole,
    capabilities: context.capabilities,
  };
}

export async function requireWorkspaceAction(
  workspaceId: string | ObjectId,
  capability: Capability,
): Promise<WorkspaceAccess> {
  const access = await requireWorkspaceMember(workspaceId);
  assertCan(access, capability);
  return access;
}

export async function requireProjectAccess(
  projectId: string | ObjectId,
  capability: Capability,
): Promise<ProjectAccess> {
  const context = await requireProjectContext(projectId);
  assertCan(context, capability);
  return withRoleAlias(context);
}

/**
 * Asset access derives the project from the asset, never from the request, and
 * hides an asset in another tenant behind the same 404 as one that is missing.
 */
export async function requireAssetAccess(
  assetId: string | ObjectId,
  capability: Capability,
): Promise<AssetAccess> {
  await requireSession();
  const id = typeof assetId === "string" ? toObjectId(assetId, "asset id") : assetId;

  const assets = await assetsCollection();
  const asset = await assets.findOne({ _id: id, status: { $ne: "deleted" } });
  if (!asset) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Asset not found");

  const context = await hideBehindNotFound(
    () => requireProjectContext(asset.projectId),
    ERROR_CODES.ASSET_NOT_FOUND,
    "Asset not found",
  );
  assertCan(context, capability);

  // Every /api/assets route comes through here, so the client-privacy rule is
  // applied once rather than per route: stream, poster, comments and metadata
  // all refuse a version that has not reached the client stage. The refusal is
  // a 404 so the existence of a draft is not disclosed either.
  if (context.isClientReviewerOnly) {
    const status = (asset as Partial<AssetVersionDocument>).workflowStatus;
    // An asset with no workflow status predates the Phase 2 migration; it is
    // not client-visible until the migration has classified it.
    if (status == null || !isClientVisibleStatus(status)) {
      throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Asset not found");
    }
  }

  return { ...withRoleAlias(context), asset };
}

/** Workspaces the signed-in user belongs to, most recently created first. */
export async function listWorkspacesForUser(userId: string): Promise<WorkspaceDocument[]> {
  const members = await workspaceMembersCollection();
  const memberships = await members
    .find({ userId }, { projection: { workspaceId: 1 } })
    .sort({ updatedAt: -1 })
    .limit(50)
    .toArray();
  if (memberships.length === 0) return [];

  const workspaces = await workspacesCollection();
  return workspaces
    .find({ _id: { $in: memberships.map((membership) => membership.workspaceId) } })
    .sort({ createdAt: 1 })
    .toArray();
}

/**
 * Projects the user may open in a workspace. Used by listings so a plain member
 * never sees a project they have no role in.
 */
export async function listVisibleProjects(
  access: WorkspaceAccess,
): Promise<ProjectDocument[] | "all"> {
  const scope = await listAccessibleProjectIds(access.workspace._id, access.user.id, access.role);
  if (scope === "all") return "all";
  if (scope.length === 0) return [];

  const projects = await projectsCollection();
  return projects.find({ _id: { $in: scope } }).toArray();
}
