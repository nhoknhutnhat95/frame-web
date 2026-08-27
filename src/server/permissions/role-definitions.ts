import type { ProjectRole } from "@/server/db/collections";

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
  // Projects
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

/**
 * Everyone who can open the project at all.
 *
 * Tagging is here rather than with the editing capabilities: a tag is how
 * somebody finds their way back to a piece of work, and the person who needs to
 * find it is not always the person allowed to rename it. Making one is the same
 * act — you cannot file under a label that does not exist yet. Renaming and
 * archiving tags stay an admin's, because those reach across every asset the
 * tag is on.
 */
const BASE_VIEW: Capability[] = ["project.view", "video.view", "tag.assign"];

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
  // Deleting the project itself, which only the workspace tier could do. The
  // client-facing capabilities it also held are deliberately NOT inherited:
  // whoever runs the project still may not approve in the client's place. A
  // client who goes quiet is handled by the review deadline, not by an
  // administrator signing for them.
  "project.delete",
];

const PROJECT_ROLE_CAPABILITIES: Record<ProjectRole, readonly Capability[]> = {
  project_admin: PROJECT_ADMIN,
  content_creator: CONTENT_CREATOR,
  internal_reviewer: INTERNAL_REVIEWER,
  client_reviewer: CLIENT_REVIEWER,
  viewer: VIEWER,
};

export const PROJECT_ROLES: readonly ProjectRole[] = [
  "project_admin",
  "content_creator",
  "internal_reviewer",
  "client_reviewer",
  "viewer",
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
