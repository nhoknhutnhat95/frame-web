import "server-only";
import { redirect } from "next/navigation";
import { ensureWorkspaceForUser } from "@/server/workspaces/bootstrap";
import { getSessionUser } from "@/server/auth/session";
import { listWorkspacesForUser } from "@/server/permissions/access";
import { serializeWorkspace } from "@/server/db/serialize";
import { workspaceMembersCollection } from "@/server/db/collections";
import type { WorkspaceDto } from "@/types/dto";

/**
 * Server Component data helpers for workspaces. These call repositories
 * directly rather than fetching our own HTTP API.
 */

/**
 * Resolves the workspace to land on after sign-in, creating the personal
 * workspace if the auth hook has not run yet (for example for a user created
 * before that hook existed).
 */
export async function resolveDefaultWorkspace(): Promise<WorkspaceDto> {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");

  const existing = await listWorkspacesForUser(user.id);
  if (existing.length > 0) {
    const members = await workspaceMembersCollection();
    const membership = await members.findOne({ workspaceId: existing[0]._id, userId: user.id });
    return serializeWorkspace(existing[0], membership?.role ?? "viewer");
  }

  const workspace = await ensureWorkspaceForUser({
    id: user.id,
    name: user.name,
    email: user.email,
  });
  return serializeWorkspace(workspace, "owner");
}

export async function listWorkspaceDtosForCurrentUser(): Promise<WorkspaceDto[]> {
  const user = await getSessionUser();
  if (!user) return [];

  const workspaces = await listWorkspacesForUser(user.id);
  if (workspaces.length === 0) return [];

  const members = await workspaceMembersCollection();
  const memberships = await members
    .find({ userId: user.id, workspaceId: { $in: workspaces.map((w) => w._id) } })
    .toArray();
  const roleById = new Map(
    memberships.map((membership) => [membership.workspaceId.toHexString(), membership.role]),
  );

  return workspaces.map((workspace) =>
    serializeWorkspace(workspace, roleById.get(workspace._id.toHexString()) ?? "viewer"),
  );
}
