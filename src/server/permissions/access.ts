import "server-only";
import { ObjectId } from "mongodb";
import { badRequest, ERROR_CODES, forbidden, notFound } from "@/lib/errors";
import {
  assetsCollection,
  projectsCollection,
  workspaceMembersCollection,
  workspacesCollection,
  type AssetDocument,
  type ProjectDocument,
  type WorkspaceDocument,
  type WorkspaceRole,
} from "@/server/db/collections";
import { requireSession, type SessionUser } from "@/server/auth/session";
import { roleCan, type Action } from "@/server/permissions/roles";

/**
 * Authorization entry points.
 *
 * Every one of these re-derives the workspace from the stored document rather
 * than trusting a client-supplied workspaceId, which is what stops one tenant
 * from reading another's project by guessing an id.
 */

export function toObjectId(value: string, label = "id"): ObjectId {
  if (!ObjectId.isValid(value)) throw badRequest(`Invalid ${label}`);
  return new ObjectId(value);
}

export interface WorkspaceAccess {
  user: SessionUser;
  workspace: WorkspaceDocument;
  role: WorkspaceRole;
}

export interface ProjectAccess extends WorkspaceAccess {
  project: ProjectDocument;
}

export interface AssetAccess extends ProjectAccess {
  asset: AssetDocument;
}

async function roleFor(workspaceId: ObjectId, userId: string): Promise<WorkspaceRole | null> {
  const members = await workspaceMembersCollection();
  const membership = await members.findOne(
    { workspaceId, userId },
    { projection: { role: 1 } },
  );
  return membership?.role ?? null;
}

/** Membership check. A non-member gets 404, not 403, so ids stay unguessable. */
export async function requireWorkspaceMember(workspaceId: string | ObjectId): Promise<WorkspaceAccess> {
  const user = await requireSession();
  const id = typeof workspaceId === "string" ? toObjectId(workspaceId, "workspace id") : workspaceId;

  const workspaces = await workspacesCollection();
  const workspace = await workspaces.findOne({ _id: id });
  if (!workspace) throw notFound(ERROR_CODES.WORKSPACE_NOT_FOUND, "Workspace not found");

  const role = await roleFor(id, user.id);
  if (!role) throw notFound(ERROR_CODES.WORKSPACE_NOT_FOUND, "Workspace not found");

  return { user, workspace, role };
}

export async function requireWorkspaceBySlug(slug: string): Promise<WorkspaceAccess> {
  const user = await requireSession();
  const workspaces = await workspacesCollection();
  const workspace = await workspaces.findOne({ slug });
  if (!workspace) throw notFound(ERROR_CODES.WORKSPACE_NOT_FOUND, "Workspace not found");

  const role = await roleFor(workspace._id, user.id);
  if (!role) throw notFound(ERROR_CODES.WORKSPACE_NOT_FOUND, "Workspace not found");

  return { user, workspace, role };
}

export async function requireWorkspaceAction(
  workspaceId: string | ObjectId,
  action: Action,
): Promise<WorkspaceAccess> {
  const access = await requireWorkspaceMember(workspaceId);
  if (!roleCan(access.role, action)) throw forbidden();
  return access;
}

export async function requireProjectAccess(
  projectId: string | ObjectId,
  action: Action,
): Promise<ProjectAccess> {
  const user = await requireSession();
  const id = typeof projectId === "string" ? toObjectId(projectId, "project id") : projectId;

  const projects = await projectsCollection();
  const project = await projects.findOne({ _id: id });
  if (!project) throw notFound(ERROR_CODES.PROJECT_NOT_FOUND, "Project not found");

  const role = await roleFor(project.workspaceId, user.id);
  if (!role) throw notFound(ERROR_CODES.PROJECT_NOT_FOUND, "Project not found");
  if (!roleCan(role, action)) throw forbidden();

  const workspaces = await workspacesCollection();
  const workspace = await workspaces.findOne({ _id: project.workspaceId });
  if (!workspace) throw notFound(ERROR_CODES.WORKSPACE_NOT_FOUND, "Workspace not found");

  return { user, workspace, role, project };
}

export async function requireAssetAccess(
  assetId: string | ObjectId,
  action: Action,
): Promise<AssetAccess> {
  const user = await requireSession();
  const id = typeof assetId === "string" ? toObjectId(assetId, "asset id") : assetId;

  const assets = await assetsCollection();
  const asset = await assets.findOne({ _id: id, status: { $ne: "deleted" } });
  if (!asset) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Video not found");

  const role = await roleFor(asset.workspaceId, user.id);
  if (!role) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Video not found");
  if (!roleCan(role, action)) throw forbidden();

  const projects = await projectsCollection();
  const project = await projects.findOne({ _id: asset.projectId });
  if (!project) throw notFound(ERROR_CODES.PROJECT_NOT_FOUND, "Project not found");

  const workspaces = await workspacesCollection();
  const workspace = await workspaces.findOne({ _id: asset.workspaceId });
  if (!workspace) throw notFound(ERROR_CODES.WORKSPACE_NOT_FOUND, "Workspace not found");

  return { user, workspace, role, project, asset };
}

/** Lists the workspaces the signed-in user belongs to, most recent first. */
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
