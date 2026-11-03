import "server-only";
import type { Collection, ObjectId } from "mongodb";
import { getDb } from "@/server/db/mongodb";
import type { Annotation } from "@/schemas/annotation";
import type { ProjectAccent } from "@/lib/constants";
import type { MediaExtension, MediaKind } from "@/lib/media-kind";

/** Document shapes as stored. All timestamps are UTC `Date` values. */

export type ProjectStatus = "active" | "archived";

export interface ProjectDocument {
  _id: ObjectId;
  name: string;
  description: string;
  status: ProjectStatus;
  /** Phase 2 additions; optional until the migration backfills them. */
  clientName?: string | null;
  dueAt?: Date | null;
  defaultInternalReviewerIds?: string[];
  defaultClientReviewerIds?: string[];
  accent: ProjectAccent;
  coverAssetId: ObjectId | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
}

export type AssetStatus = "uploading" | "assembling" | "processing" | "ready" | "error" | "deleted";

export interface AssetDocument {
  _id: ObjectId;
  projectId: ObjectId;
  uploadedBy: string;

  displayName: string;
  originalName: string;
  safeExtension: MediaExtension;
  mimeType: string;
  /**
   * Video, audio or an image.
   *
   * Optional because everything written before the app accepted anything but
   * video predates it; `mediaKindOf` reads those rows as video, which is what
   * they are. New uploads always record it.
   */
  kind?: MediaKind | null;
  byteSize: number;
  sha256: string | null;

  storageKey: string | null;
  posterKey: string | null;

  /**
   * Transcoded copies, and where the worker that makes them has got to.
   *
   * Absent on anything uploaded before this existed, and on anything the worker
   * has not reached: the original is then the only thing to play, which is what
   * happened before renditions existed at all.
   */
  renditionStatus?: "pending" | "running" | "done" | "error" | null;
  /** Set while a worker holds it, so a second worker leaves it alone. */
  renditionClaimedAt?: Date | null;
  /**
   * When it entered the queue — which is not when it was uploaded. A version
   * re-queued after a fix, or picked up by a backfill, has waited since then
   * and not since the day its bytes arrived.
   */
  renditionQueuedAt?: Date | null;
  renditions?: Array<{
    height: number;
    width: number;
    byteSize: number;
    storageKey: string;
  }> | null;

  // Versions uploaded before D137 also carry `storyboardKey` and `storyboard`,
  // for the frame strip that was dropped there. Nothing reads them, and the
  // sheet they point at goes when the asset's directory is deleted.

  /**
   * One wide image of an audio waveform, drawn across the whole duration.
   * Without it an audio timeline is a plain bar and the only way to find the
   * moment worth commenting on is to listen for it.
   */
  waveformKey?: string | null;
  waveform?: { width: number; height: number } | null;

  /**
   * A script, extracted once when it was uploaded.
   *
   * Stored rather than re-parsed on every view, because a comment anchors to a
   * block index and a character range: re-extracting at render time would let a
   * change in the parser shift every offset in every comment ever left, with
   * nothing to compare against.
   */
  script?: {
    blocks: Array<{ type: string; text: string }>;
    characterCount: number;
  } | null;

  /**
   * The script version this was made from.
   *
   * Resolved when the version is linked to its video: the newest script that
   * had been approved by then, or the newest script at all if none had. Recorded
   * rather than derived, because a script gets revised — a cut made from script
   * v3 must not start claiming to come from v5 once somebody rewrites it.
   *
   * Null on a script itself, on anything not made from a script, and on
   * everything uploaded before scripts existed.
   */
  scriptAssetId?: ObjectId | null;

  status: AssetStatus;
  errorCode: string | null;
  errorMessage: string | null;

  durationMs: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  isVariableFrameRate: boolean | null;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean | null;
  /**
   * Whether a browser can play the original file directly.
   *
   * False for a codec the worker reads but browsers do not — HEVC — where the
   * original is kept and the copies the worker makes are what gets played.
   * Absent on anything uploaded before this existed, all of which was refused
   * unless playable, so absent reads as true.
   *
   * True as well for anything uploaded, or left waiting, while transcoding was
   * off (D162): it is streamed as it is, being the only file there is.
   * `backfill:playable-copies` queues their copies once it is on again.
   */
  originalPlayable?: boolean | null;

  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export type UploadSessionStatus =
  "created" | "uploading" | "assembling" | "completed" | "cancelled" | "expired" | "error";

export interface UploadSessionDocument {
  _id: ObjectId;
  assetId: ObjectId;
  projectId: ObjectId;
  userId: string;

  fileName: string;
  mimeType: string;
  byteSize: number;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: number[];
  receivedBytes: number;

  status: UploadSessionStatus;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;

  /**
   * Phase 2: which video this upload becomes a version of. Resolved and
   * validated when the session is created, so `complete` does not have to
   * re-derive it after the bytes have already been transferred.
   */
  videoId?: ObjectId | null;
  basedOnAssetId?: ObjectId | null;
  changeSummary?: string;
}

export type CommentVisibility = "project" | "public";

/**
 * Who a comment is addressed to. Replaces the MVP visibility flag:
 * project -> internal, public -> public. A client reviewer never sees
 * internal, and internal roles never see a client comment as public.
 */
export type CommentAudience = "internal" | "client" | "public";
export type CommentStatus = "open" | "resolved";

export type CommentAuthor = { type: "user"; userId: string } | { type: "guest"; name: string };

export interface CommentDocument {
  _id: ObjectId;
  projectId: ObjectId;
  assetId: ObjectId;

  author: CommentAuthor;
  body: string;
  timeMs: number;
  /**
   * The stretch of a script this comment is about.
   *
   * The quote is stored alongside the offsets, and it is the part that lasts:
   * offsets only mean anything against the exact blocks they were taken from,
   * so when a later version says something different the comment can still show
   * what was highlighted rather than pointing at whatever now sits there.
   */
  textAnchor?: {
    blockIndex: number;
    start: number;
    end: number;
    quote: string;
  } | null;
  visibility: CommentVisibility;
  audience: CommentAudience;
  status: CommentStatus;
  annotation: Annotation | null;

  createdAt: Date;
  updatedAt: Date;
  editedAt: Date | null;
  resolvedAt: Date | null;
  resolvedBy: string | null;
}

export type SharePermission = "view" | "comment";

export interface ShareLinkDocument {
  _id: ObjectId;
  projectId: ObjectId;
  assetId: ObjectId;
  createdBy: string;

  tokenHash: string;
  permission: SharePermission;
  expiresAt: Date | null;
  revokedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

/** Better Auth owns these; we only read the user profile for display. */
export interface AuthUserDocument {
  _id: ObjectId | string;
  id?: string;
  name?: string;
  /**
   * What the account signs in with, and what every screen calls it by.
   * Lowered. Written by Better Auth's username plugin, or by the migration
   * that named the accounts made before it.
   */
  username?: string;
  /**
   * Not an address anybody has. A placeholder on every account made since
   * login names; on an older one, the address it was made with, which sign-in
   * still accepts. Never shown.
   */
  email?: string;
  image?: string | null;
  /**
   * An administrator of the installation, not of a project.
   *
   * Creating an account and reading the audit log belong to nobody in
   * particular otherwise: a project is the top of the tree, and neither of
   * those is a thing that happens inside one. This is the only role that is
   * not a project role, and it is deliberately a single flag — there is no
   * owner above it.
   */
  isAdmin?: boolean;
  /**
   * A client's account, as an administrator marked it (D160).
   *
   * Nothing a project role says: it is about whose projects these are. What a
   * client account starts is open to every account that is not a client's, to
   * watch and download, without anybody being invited.
   */
  isClient?: boolean;
  /**
   * When an administrator deleted the account (D157). Nothing is erased: the
   * account stops signing in and drops out of every list of people, while
   * what it did — its comments, its uploads, the log — keeps its name.
   */
  deletedAt?: Date | null;
  /** Who deleted it. */
  deletedBy?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export const COLLECTION_NAMES = {
  projects: "projects",
  assets: "assets",
  uploadSessions: "upload_sessions",
  comments: "comments",
  shareLinks: "share_links",
  authUsers: "user",
} as const;

export async function projectsCollection(): Promise<Collection<ProjectDocument>> {
  return (await getDb()).collection<ProjectDocument>(COLLECTION_NAMES.projects);
}

export async function assetsCollection(): Promise<Collection<AssetDocument>> {
  return (await getDb()).collection<AssetDocument>(COLLECTION_NAMES.assets);
}

export async function uploadSessionsCollection(): Promise<Collection<UploadSessionDocument>> {
  return (await getDb()).collection<UploadSessionDocument>(COLLECTION_NAMES.uploadSessions);
}

export async function commentsCollection(): Promise<Collection<CommentDocument>> {
  return (await getDb()).collection<CommentDocument>(COLLECTION_NAMES.comments);
}

export async function shareLinksCollection(): Promise<Collection<ShareLinkDocument>> {
  return (await getDb()).collection<ShareLinkDocument>(COLLECTION_NAMES.shareLinks);
}

export async function authUsersCollection(): Promise<Collection<AuthUserDocument>> {
  return (await getDb()).collection<AuthUserDocument>(COLLECTION_NAMES.authUsers);
}

/* ------------------------------------------------------------------------ */
/* Phase 2: content workflow and collaboration                               */
/* ------------------------------------------------------------------------ */

export type ProjectRole =
  "project_admin" | "content_creator" | "internal_reviewer" | "client_reviewer" | "viewer";

export interface ProjectMemberDocument {
  _id: ObjectId;
  projectId: ObjectId;
  userId: string;
  roles: ProjectRole[];
  status: "active" | "suspended";
  /**
   * Suspended because the account was deleted, rather than by a project's
   * admin (D158): what restoring the account sets active again, and nothing
   * a project chose to suspend on its own.
   */
  suspendedWithAccount?: boolean;
  invitedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectInvitationDocument {
  _id: ObjectId;
  projectId: ObjectId;
  /**
   * The login name it is made out to, lowered. It may be nobody's yet: an
   * invitation can be sent ahead of the account.
   */
  username: string;
  roles: ProjectRole[];
  /** Only the SHA-256 of the invite token is stored, never the token itself. */
  tokenHash: string;
  invitedBy: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  /**
   * Set when the person it was sent to turned it down. Optional because older
   * rows never had it; a missing field reads as null.
   */
  declinedAt?: Date | null;
  createdAt: Date;
}

export type VideoLifecycleStatus = "active" | "archived" | "deleted";

/**
 * A logical piece of content. The file itself lives in `assets`, which Phase 2
 * reuses as the version record.
 */
export interface VideoDocument {
  _id: ObjectId;
  projectId: ObjectId;

  title: string;
  description: string;
  lifecycleStatus: VideoLifecycleStatus;
  tagIds: ObjectId[];

  /**
   * Which folder holds this video, or null for the project root. Optional
   * because a pre-folders database has never written it; every read treats
   * missing and null alike.
   */
  folderId?: ObjectId | null;

  internalReviewerIds: string[];
  clientReviewerIds: string[];

  currentAssetId: ObjectId | null;
  approvedAssetId: ObjectId | null;
  latestVersionNumber: number;

  /**
   * The script this was made from, when it is not one itself.
   *
   * A card holds one kind of asset and one line of versions of it. The script
   * is its own card; the cut, the voiceover and the stills made from it are
   * theirs, each pointing back here. Optional because a script points at
   * nothing, because a cut need not come from a script at all, and because
   * cards made before this did not record it.
   */
  scriptVideoId?: ObjectId | null;

  /**
   * A card that is only a web address — a script kept in Google Docs, say —
   * opened in a new tab rather than reviewed here (D154). It has no versions,
   * so it never reaches a client or a review, and it must never be taken for
   * an upload that did not finish. Optional because cards made before links
   * never wrote it; missing and null read alike.
   */
  link?: { url: string } | null;

  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
  deletedAt: Date | null;
}

export type VideoVersionWorkflowStatus =
  | "draft"
  | "pending_internal_review"
  | "internal_changes_requested"
  | "pending_client_review"
  | "client_changes_requested"
  | "approved"
  | "superseded"
  | "archived";

/**
 * Fields that turn an asset into a video version. Declared separately because
 * a pre-migration asset does not carry them yet.
 */
export interface VideoVersionFields {
  videoId: ObjectId;
  versionNumber: number;
  basedOnAssetId: ObjectId | null;
  changeSummary: string;
  workflowStatus: VideoVersionWorkflowStatus;
  /** Bumped on every transition; the basis for conditional updates. */
  workflowRevision: number;

  internalSubmittedAt: Date | null;
  /**
   * How long that review was given, snapshotted when it was submitted.
   *
   * Optional: everything submitted before the pace reached this stage ran under
   * a flat 24 hours, and `internalDueAtOf` reads those rows as exactly that.
   */
  internalTimeoutHours?: number | null;
  internalApprovedAt: Date | null;
  internalApprovedBy: string | null;
  clientSubmittedAt: Date | null;
  clientApprovedAt: Date | null;
  clientApprovedBy: string | null;
  activeClientReviewRequestId: ObjectId | null;
}

export type AssetVersionDocument = AssetDocument & VideoVersionFields;

export type ClientReviewRequestStatus =
  "pending" | "responded" | "approved" | "changes_requested" | "auto_approved" | "cancelled";

export interface ClientReviewRequestDocument {
  _id: ObjectId;
  projectId: ObjectId;
  videoId: ObjectId;
  assetId: ObjectId;
  requestNumber: number;

  /** Snapshot of the rule at submit time, so history survives a policy change. */
  timeoutHours: number;
  status: ClientReviewRequestStatus;

  requestedBy: string;
  submittedAt: Date;
  dueAt: Date;
  firstClientResponseAt: Date | null;
  completedAt: Date | null;
  autoApprovedAt: Date | null;

  cancelledBy: string | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;

  workflowRevisionAtSubmit: number;
  createdAt: Date;
  updatedAt: Date;
}

export type ReviewStage = "internal" | "client";

export type ReviewDecisionType =
  "approved" | "auto_approved" | "changes_requested" | "admin_override";

/** Immutable. A correction is a new record referencing the old one. */
export interface ReviewDecisionDocument {
  _id: ObjectId;
  projectId: ObjectId;
  videoId: ObjectId;
  assetId: ObjectId;
  versionNumber: number;
  stage: ReviewStage;
  decision: ReviewDecisionType;
  note: string | null;
  decisionSource: "user" | "system";
  decidedBy: string | null;
  idempotencyKey: string;
  /** Set on auto-approval, to measure worker lag against the original deadline. */
  scheduledDueAt: Date | null;
  createdAt: Date;
}

export type FeedbackResolutionValue = "addressed" | "not_addressed" | "not_applicable";

export interface FeedbackResolutionDocument {
  _id: ObjectId;
  projectId: ObjectId;
  videoId: ObjectId;
  sourceAssetId: ObjectId;
  targetAssetId: ObjectId;
  sourceCommentId: ObjectId;
  resolution: FeedbackResolutionValue;
  note: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface TagDocument {
  _id: ObjectId;
  projectId: ObjectId;
  name: string;
  nameNormalized: string;
  color: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
}

export type ActivityActor =
  { type: "user"; userId: string } | { type: "guest"; name: string } | { type: "system" };

export type ActivityEntityType =
  | "project"
  | "member"
  | "video"
  | "version"
  | "comment"
  | "review"
  | "tag"
  | "folder"
  // A link, which is the one entity here that is held by somebody with no
  // account at all.
  | "share"
  // A background process. Not a record anybody owns, but turning one off stops
  // deadlines being enforced, and that belongs in the same history as the rest.
  | "worker";

export interface ActivityLogDocument {
  _id: ObjectId;
  projectId: ObjectId | null;
  videoId: ObjectId | null;
  assetId: ObjectId | null;

  actor: ActivityActor;
  action: string;
  entityType: ActivityEntityType;
  entityId: string;
  /** Composed on the server; never accepts markup from a client. */
  summary: string;
  metadata: Record<string, string | number | boolean | null>;
  /** Present when the event must not be written twice on retry. */
  dedupeKey: string | null;
  /** Events a client reviewer is allowed to see. */
  clientVisible: boolean;
  createdAt: Date;
}

export interface NotificationDocument {
  _id: ObjectId;
  recipientId: string;
  projectId: ObjectId | null;
  videoId: ObjectId | null;
  assetId: ObjectId | null;
  actorId: string | null;

  type: string;
  title: string;
  body: string;
  href: string;
  dedupeKey: string | null;

  readAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
}

export interface NotificationPreferenceDocument {
  _id: ObjectId;
  userId: string;
  mutedProjectIds: ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

/**
 * An administrator's switch for one worker.
 *
 * Its own collection rather than a field on the heartbeat: the heartbeat is
 * written by the worker and this is written about it, and one document with
 * two writers is how a pause gets cleared by the next pass.
 */
export interface WorkerControlDocument {
  _id: string;
  paused: boolean;
  pausedAt: Date | null;
  pausedBy: string | null;
}

/** Heartbeat written by each worker so /api/health and the admin page can report on it. */
export interface WorkerHeartbeatDocument {
  _id: string;
  lastRunAt: Date;
  lastResult: string;

  /** What the last pass looked at and did. Per worker; they count different things. */
  counters?: Record<string, number>;
  /**
   * The product rules the process had loaded when it last ran.
   *
   * A worker keeps whatever code it started with, so this is the only way to
   * see that one is enforcing a rule the app has since changed — which reads
   * from outside as a deadline passing with nothing happening.
   */
  rules?: Record<string, number | string>;
  /** How often the loop wakes, so a quiet worker can be told from a stalled one. */
  intervalSeconds?: number | null;
  /** When the process booted. Older than the last deploy means it is stale. */
  startedAt?: Date;

  /** Written by the deadline worker before counters were general. */
  scanned?: number;
  autoApproved?: number;
  failed?: number;
}

/**
 * A folder inside a project.
 *
 * Folders nest, so a document carries its whole ancestor chain rather than
 * only its parent. That is what makes "everything under this folder" a single
 * indexed query instead of a recursive walk, and it is what a move has to
 * rewrite for the subtree it carries with it.
 */
export interface FolderDocument {
  _id: ObjectId;
  projectId: ObjectId;
  /** Null at the project root. */
  parentFolderId: ObjectId | null;
  /** Every ancestor, outermost first, excluding this folder. */
  ancestorIds: ObjectId[];
  name: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * One person's opinion of one video, out of five.
 *
 * Attributed rather than shared. Every other judgement in this app carries a
 * name — comments, review decisions, feedback resolutions — and a single field
 * anyone could overwrite would let a client quietly replace an internal
 * reviewer's score with no record that it happened. The number a row shows is
 * the average across everyone who rated.
 *
 * On the video rather than the version: a rating is what people think of the
 * piece of content, and resetting it every time somebody uploads a new cut
 * would throw away the only thing being asked for.
 */
export interface RatingDocument {
  _id: ObjectId;
  projectId: ObjectId;
  videoId: ObjectId;
  userId: string;
  /** 1 to 5. Clearing a rating deletes the row rather than storing a zero. */
  value: number;
  createdAt: Date;
  updatedAt: Date;
}

export const PHASE2_COLLECTION_NAMES = {
  projectMembers: "project_members",
  projectInvitations: "project_invitations",
  videos: "videos",
  reviewRequests: "review_requests",
  reviewDecisions: "review_decisions",
  feedbackResolutions: "feedback_resolutions",
  tags: "tags",
  activityLogs: "activity_logs",
  notifications: "notifications",
  notificationPreferences: "notification_preferences",
  workerHeartbeats: "worker_heartbeats",
  workerControls: "worker_controls",
  folders: "folders",
  ratings: "ratings",
} as const;

export async function projectMembersCollection(): Promise<Collection<ProjectMemberDocument>> {
  return (await getDb()).collection<ProjectMemberDocument>(PHASE2_COLLECTION_NAMES.projectMembers);
}

export async function projectInvitationsCollection(): Promise<
  Collection<ProjectInvitationDocument>
> {
  return (await getDb()).collection<ProjectInvitationDocument>(
    PHASE2_COLLECTION_NAMES.projectInvitations,
  );
}

export async function videosCollection(): Promise<Collection<VideoDocument>> {
  return (await getDb()).collection<VideoDocument>(PHASE2_COLLECTION_NAMES.videos);
}

export async function reviewRequestsCollection(): Promise<Collection<ClientReviewRequestDocument>> {
  return (await getDb()).collection<ClientReviewRequestDocument>(
    PHASE2_COLLECTION_NAMES.reviewRequests,
  );
}

export async function reviewDecisionsCollection(): Promise<Collection<ReviewDecisionDocument>> {
  return (await getDb()).collection<ReviewDecisionDocument>(
    PHASE2_COLLECTION_NAMES.reviewDecisions,
  );
}

export async function feedbackResolutionsCollection(): Promise<
  Collection<FeedbackResolutionDocument>
> {
  return (await getDb()).collection<FeedbackResolutionDocument>(
    PHASE2_COLLECTION_NAMES.feedbackResolutions,
  );
}

export async function tagsCollection(): Promise<Collection<TagDocument>> {
  return (await getDb()).collection<TagDocument>(PHASE2_COLLECTION_NAMES.tags);
}

export async function activityLogsCollection(): Promise<Collection<ActivityLogDocument>> {
  return (await getDb()).collection<ActivityLogDocument>(PHASE2_COLLECTION_NAMES.activityLogs);
}

export async function notificationsCollection(): Promise<Collection<NotificationDocument>> {
  return (await getDb()).collection<NotificationDocument>(PHASE2_COLLECTION_NAMES.notifications);
}

export async function notificationPreferencesCollection(): Promise<
  Collection<NotificationPreferenceDocument>
> {
  return (await getDb()).collection<NotificationPreferenceDocument>(
    PHASE2_COLLECTION_NAMES.notificationPreferences,
  );
}

export async function workerControlsCollection(): Promise<Collection<WorkerControlDocument>> {
  return (await getDb()).collection<WorkerControlDocument>(PHASE2_COLLECTION_NAMES.workerControls);
}

export async function workerHeartbeatsCollection(): Promise<Collection<WorkerHeartbeatDocument>> {
  return (await getDb()).collection<WorkerHeartbeatDocument>(
    PHASE2_COLLECTION_NAMES.workerHeartbeats,
  );
}

export async function foldersCollection(): Promise<Collection<FolderDocument>> {
  return (await getDb()).collection<FolderDocument>(PHASE2_COLLECTION_NAMES.folders);
}

export async function ratingsCollection(): Promise<Collection<RatingDocument>> {
  return (await getDb()).collection<RatingDocument>(PHASE2_COLLECTION_NAMES.ratings);
}

/** True once the migration has attached version fields to an asset. */
export function isVersionAsset(asset: AssetDocument): asset is AssetVersionDocument {
  return (asset as Partial<VideoVersionFields>).videoId != null;
}
