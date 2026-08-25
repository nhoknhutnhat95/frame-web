import type { ProjectRole, WorkspaceRole } from "@/server/db/collections";

/**
 * The Phase 2 permission matrix, as pure data.
 *
 * Kept free of database access so it can be asserted exhaustively in tests and
 * read in one sitting when auditing who can do what.
 *
 * Capabilities answer "is this role allowed to attempt the action". They do not
 * answer the workflow guard questions ("is this the person who uploaded the
 * version", "has internal review happened yet") — those live in
 * `transition-policy.ts`, because they depend on record state rather than role.
 */

export type Capability =
  // Workspace administration
  | "workspace.view"
  | "workspace.manage"
  | "workspace.members.manage"
  // Projects
  | "project.create"
  | "project.view"
  | "project.update"
  | "project.archive"
  | "project.delete"
  | "project.members.manage"
  | "project.settings.manage"
  // Videos and versions
  | "video.create"
  | "video.view"
  | "video.updateMetadata"
  | "video.archive"
  // Removing your own work while it is still yours to change. The state half of
  // that rule -- whose it is, and how far it has gone -- lives in
  // `video-deletion.ts`, because it depends on the record and not the role.
  | "video.deleteOwnDraft"
  // Scoring a video out of five. An opinion, like a comment, so it belongs to
  // whoever may leave one rather than to whoever may edit the video.
  | "video.rate"
  | "version.upload"
  | "version.viewInternal"
  | "version.viewClientVisible"
  // Tags
  | "tag.assign"
  | "tag.manage"
  // Folders: creating them, renaming them, and moving content between them
  | "folder.manage"
  // Review workflow
  | "review.submitInternal"
  | "review.internalDecision"
  | "review.clientDecision"
  | "review.reissueRequest"
  | "review.override"
  // Comments
  | "comment.internal"
  | "comment.client"
  | "comment.moderateAny"
  // Public share links, carried over from the MVP
  | "share.view"
  | "share.manage"
  // Observability
  | "activity.viewInternal"
  | "activity.viewClient"
  | "notification.receiveInternal";

/** Everyone who can open the project at all. */
const BASE_VIEW: Capability[] = ["workspace.view", "project.view", "video.view"];

const VIEWER: Capability[] = [
  ...BASE_VIEW,
  "version.viewInternal",
  "version.viewClientVisible",
  "activity.viewInternal",
];

/**
 * A client reviewer is deliberately *not* built on VIEWER: they must never see
 * internal versions, internal comments or internal activity.
 */
const CLIENT_REVIEWER: Capability[] = [
  ...BASE_VIEW,
  "version.viewClientVisible",
  "comment.client",
  "video.rate",
  "review.clientDecision",
  "activity.viewClient",
];

const CONTENT_CREATOR: Capability[] = [
  ...VIEWER,
  "video.create",
  "video.updateMetadata",
  "version.upload",
  "video.deleteOwnDraft",
  "tag.assign",
  // Whoever puts the content in the project is who arranges it.
  "folder.manage",
  "review.submitInternal",
  "comment.internal",
  "video.rate",
  "notification.receiveInternal",
  // A creator sends preview links; the formal client review runs separately.
  "share.view",
  "share.manage",
];

const INTERNAL_REVIEWER: Capability[] = [
  ...VIEWER,
  "comment.internal",
  "video.rate",
  "review.internalDecision",
  "notification.receiveInternal",
];

const PROJECT_ADMIN: Capability[] = [
  ...CONTENT_CREATOR,
  ...INTERNAL_REVIEWER,
  "project.update",
  "project.archive",
  "project.members.manage",
  "project.settings.manage",
  "video.archive",
  "tag.manage",
  "review.reissueRequest",
  "review.override",
  "comment.moderateAny",
];

const WORKSPACE_ADMIN: Capability[] = [
  ...PROJECT_ADMIN,
  "workspace.manage",
  "workspace.members.manage",
  "project.create",
  "project.delete",
  "review.clientDecision",
  "comment.client",
  "activity.viewClient",
];

const WORKSPACE_OWNER: Capability[] = [...WORKSPACE_ADMIN];

const PROJECT_ROLE_CAPABILITIES: Record<ProjectRole, readonly Capability[]> = {
  project_admin: PROJECT_ADMIN,
  content_creator: CONTENT_CREATOR,
  internal_reviewer: INTERNAL_REVIEWER,
  client_reviewer: CLIENT_REVIEWER,
  viewer: VIEWER,
};

/**
 * Workspace roles. `workspace_member` grants nothing on its own; a plain member
 * only sees a project once they appear in `project_members`.
 *
 * The legacy MVP role names map onto their nearest Phase 2 equivalent so a
 * database that has not been migrated yet still behaves sensibly.
 */
const WORKSPACE_ROLE_CAPABILITIES: Record<WorkspaceRole, readonly Capability[]> = {
  workspace_owner: WORKSPACE_OWNER,
  workspace_admin: WORKSPACE_ADMIN,
  workspace_member: ["workspace.view"],

  owner: WORKSPACE_OWNER,
  editor: PROJECT_ADMIN,
  commenter: INTERNAL_REVIEWER,
  viewer: VIEWER,
};

export const PROJECT_ROLES: readonly ProjectRole[] = [
  "project_admin",
  "content_creator",
  "internal_reviewer",
  "client_reviewer",
  "viewer",
];

export const WORKSPACE_ROLES: readonly WorkspaceRole[] = [
  "workspace_owner",
  "workspace_admin",
  "workspace_member",
];

export const PROJECT_ROLE_LABELS: Record<ProjectRole, string> = {
  project_admin: "Project admin",
  content_creator: "Content creator",
  internal_reviewer: "Internal reviewer",
  client_reviewer: "Client reviewer",
  viewer: "Viewer",
};

export const PROJECT_ROLE_DESCRIPTIONS: Record<ProjectRole, string> = {
  project_admin: "Manages members, tags and settings, and can override the workflow.",
  content_creator: "Creates assets, uploads versions and submits them for internal review.",
  internal_reviewer: "Reviews internally, then approves or requests changes.",
  client_reviewer: "Sees only what has passed internal review, and approves or requests changes.",
  viewer: "Read-only access to internal content.",
};

export const WORKSPACE_ROLE_LABELS: Record<string, string> = {
  workspace_owner: "Workspace owner",
  workspace_admin: "Workspace admin",
  workspace_member: "Member",
  owner: "Workspace owner",
  editor: "Project admin",
  commenter: "Internal reviewer",
  viewer: "Viewer",
};

/** Workspace roles that administer the workspace itself. */
export function isWorkspaceAdminRole(role: WorkspaceRole): boolean {
  return role === "workspace_owner" || role === "workspace_admin" || role === "owner";
}

export function capabilitiesForWorkspaceRole(role: WorkspaceRole): Set<Capability> {
  return new Set(WORKSPACE_ROLE_CAPABILITIES[role] ?? []);
}

export function capabilitiesForProjectRole(role: ProjectRole): Set<Capability> {
  return new Set(PROJECT_ROLE_CAPABILITIES[role] ?? []);
}

/**
 * A user may hold several project roles at once; the effective set is their
 * union. That is what makes "creator who is also an internal reviewer" work,
 * and why self-approval has to be blocked by a separate state-aware guard
 * rather than by withholding a capability.
 */
export function unionProjectCapabilities(roles: readonly ProjectRole[]): Set<Capability> {
  const capabilities = new Set<Capability>();
  for (const role of roles) {
    for (const capability of PROJECT_ROLE_CAPABILITIES[role] ?? []) capabilities.add(capability);
  }
  return capabilities;
}

/**
 * True when every role the user holds in the project is `client_reviewer`.
 * Client-only members get a different navigation, a filtered comment feed and
 * no access to internal versions.
 */
export function isClientOnly(roles: readonly ProjectRole[]): boolean {
  return roles.length > 0 && roles.every((role) => role === "client_reviewer");
}
