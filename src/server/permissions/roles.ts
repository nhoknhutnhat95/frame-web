import type { WorkspaceRole } from "@/server/db/collections";

/**
 * The permission matrix.
 *
 * Kept as pure data so it can be unit-tested without a database, and so there
 * is exactly one place to read when auditing who can do what.
 */

export const WORKSPACE_ROLES = ["owner", "editor", "commenter", "viewer"] as const;

export type Action =
  // Workspace
  | "workspace.view"
  | "workspace.manage"
  // Projects
  | "project.view"
  | "project.create"
  | "project.update"
  | "project.archive"
  | "project.delete"
  // Assets
  | "asset.view"
  | "asset.upload"
  | "asset.update"
  | "asset.delete"
  // Comments
  | "comment.view"
  | "comment.create"
  | "comment.updateOwn"
  | "comment.updateAny"
  | "comment.deleteOwn"
  | "comment.deleteAny"
  | "comment.resolveOwn"
  | "comment.resolveAny"
  // Sharing
  | "share.view"
  | "share.manage";

const VIEWER: Action[] = ["workspace.view", "project.view", "asset.view", "comment.view"];

const COMMENTER: Action[] = [
  ...VIEWER,
  "comment.create",
  "comment.updateOwn",
  "comment.deleteOwn",
  "comment.resolveOwn",
];

const EDITOR: Action[] = [
  ...COMMENTER,
  "project.create",
  "project.update",
  "project.archive",
  "asset.upload",
  "asset.update",
  "asset.delete",
  "comment.updateAny",
  "comment.deleteAny",
  "comment.resolveAny",
  "share.view",
  "share.manage",
];

const OWNER: Action[] = [...EDITOR, "workspace.manage", "project.delete"];

const MATRIX: Record<WorkspaceRole, ReadonlySet<Action>> = {
  owner: new Set(OWNER),
  editor: new Set(EDITOR),
  commenter: new Set(COMMENTER),
  viewer: new Set(VIEWER),
};

export function roleCan(role: WorkspaceRole, action: Action): boolean {
  return MATRIX[role]?.has(action) ?? false;
}

export function actionsForRole(role: WorkspaceRole): Action[] {
  return [...(MATRIX[role] ?? [])];
}

/**
 * Resolves an "own or any" pair. `comment.updateOwn` grants the action only
 * when the actor authored the comment; `comment.updateAny` grants it outright.
 */
export function roleCanActOn(
  role: WorkspaceRole,
  ownAction: Action,
  anyAction: Action,
  isOwnResource: boolean,
): boolean {
  if (roleCan(role, anyAction)) return true;
  return isOwnResource && roleCan(role, ownAction);
}

/** Public share links map onto the two most restricted roles. */
export function roleForSharePermission(permission: "view" | "comment"): WorkspaceRole {
  return permission === "comment" ? "commenter" : "viewer";
}
