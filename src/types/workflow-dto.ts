import type { MediaKind } from "@/lib/media-kind";
import type { AssetDto, AssetStatusDto } from "@/types/dto";

/** Wire types for the Phase 2 workflow, shared by the server and the browser. */

export type WorkflowStatusDto =
  | "draft"
  | "pending_internal_review"
  | "internal_changes_requested"
  | "pending_client_review"
  | "client_changes_requested"
  | "approved"
  | "superseded"
  | "archived";

export type ProjectRoleDto =
  "project_admin" | "content_creator" | "internal_reviewer" | "client_reviewer" | "viewer";

export interface VersionSummaryDto extends AssetDto {
  videoId: string;
  versionNumber: number;
  changeSummary: string;
  workflowStatus: WorkflowStatusDto;
  workflowRevision: number;
  basedOnVersionId: string | null;
  isCurrent: boolean;
  isApproved: boolean;
  /**
   * For a client: this is the version they are shown, and the team is revising
   * it — a newer one is still in the team's hands (D148).
   */
  isBeingRevised: boolean;
  /** When it entered internal review, which is what the clock counts from. */
  internalSubmittedAt: string | null;
  /**
   * When that review reads as late. Computed from the same rule the server
   * uses, so the screen counts down to it rather than working one out.
   */
  internalDueAt: string | null;
  internalApprovedAt: string | null;
  clientSubmittedAt: string | null;
}

/** A version taken off its card: where it stood in the history, and when (D152). */
export interface DeletedVersionDto {
  id: string;
  versionNumber: number;
  deletedAt: string | null;
}

export interface ClientReviewRequestSummaryDto {
  id: string;
  requestNumber: number;
  timeoutHours: number;
  status:
    "pending" | "responded" | "approved" | "changes_requested" | "auto_approved" | "cancelled";
  submittedAt: string;
  dueAt: string;
  firstClientResponseAt: string | null;
  autoApprovedAt: string | null;
  /** Computed on the server; the client countdown is display only. */
  isOverdue: boolean;
  msRemaining: number;
}

export interface DecisionSummaryDto {
  id: string;
  stage: "internal" | "client";
  decision: "approved" | "auto_approved" | "changes_requested" | "admin_override";
  note: string | null;
  decidedByName: string | null;
  decisionSource: "user" | "system";
  versionNumber: number;
  createdAt: string;
  autoApprovalDelayMs: number | null;
}

export interface FeedbackResolutionDto {
  sourceCommentId: string;
  sourceAssetId: string;
  resolution: "addressed" | "not_addressed" | "not_applicable";
  note: string | null;
}

/** What the signed-in viewer may do with the version they are looking at. */
export interface WorkflowCapabilitiesDto {
  canDecideInternal: boolean;
  canDecideClient: boolean;
  canUploadVersion: boolean;
  /** Whether they may write a comment on this at all, of either audience. */
  canComment: boolean;
  /** Put an existing tag on it, which is not the same as making the tags. */
  canAssignTags: boolean;
  /** Hand out a link to somebody with no account. */
  canShare: boolean;
  /** May change the video's details, which includes the frame on its card. */
  canEditMetadata: boolean;
  /** May score it out of five. An opinion, not an edit. */
  canRate: boolean;
  canOverride: boolean;
  canManageMembers: boolean;
  canManageTags: boolean;
  isClientReviewer: boolean;
  /** True when viewing anything other than the newest version. */
  /** True when the viewer uploaded the version they are looking at. */
  isUploader: boolean;
  isViewingOldVersion: boolean;
}

export interface FolderSummaryDto {
  id: string;
  projectId: string;
  parentFolderId: string | null;
  name: string;
  ancestorIds: string[];
  /** Child folders plus videos sitting directly inside. */
  itemCount: number;
  /** Bytes under this folder at any depth, counting only what the viewer may see. */
  byteSize: number;
  /** Up to four posters from inside, for the folder's preview mosaic. */
  previewPosterUrls: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FolderCrumbDto {
  id: string;
  name: string;
}

/** Every folder in the project, flattened for a picker. */
export interface FolderOptionDto {
  id: string;
  name: string;
  depth: number;
  parentFolderId: string | null;
  ancestorIds: string[];
}

/** One downloadable version, as a card's menu lists it. */
export interface VideoVersionOptionDto {
  id: string;
  versionNumber: number;
  /**
   * Which line this version is on. Numbers repeat across kinds — a card's
   * script and its first cut are both v1 — so a list that spans them says the
   * number and the kind or it says nothing at all.
   */
  kind: MediaKind;
  byteSize: number;
  createdAt: string;
  isCurrent: boolean;
  isApproved: boolean;
}

/**
 * The script a piece of work is read against.
 *
 * Carried by the review screen for everything that is not a script itself, so
 * the words can be opened beside the cut without leaving the page.
 */
export interface ScriptSourceDto {
  asset: AssetDto;
  /** The script's own card, for the link that goes there to comment on it. */
  videoId: string;
  title: string;
  versionNumber: number;
  isApproved: boolean;
}

export interface VideoSummaryDto {
  id: string;
  projectId: string;
  title: string;
  description: string;
  lifecycleStatus: "active" | "archived" | "deleted";
  tagIds: string[];
  /** Which folder holds this video; null at the project root. */
  folderId: string | null;
  /** Bytes across every version, which is what a folder totals up. */
  byteSize: number;
  /** Every version this viewer may download, newest first. */
  versions: VideoVersionOptionDto[];
  currentVersionId: string | null;
  currentVersionNumber: number;
  approvedVersionId: string | null;
  approvedVersionNumber: number | null;
  workflowStatus: WorkflowStatusDto | null;
  /**
   * For a client: the version this card stands on is one the team is revising,
   * so it reads "Đang sửa" rather than that version's own status (D148).
   */
  isBeingRevised: boolean;
  /**
   * What the current version is. A card shows a photograph differently from a
   * voiceover, and neither the same as a video, so it has to know.
   */
  kind: MediaKind;
  posterUrl: string | null;
  /** Null for anything without a timeline, which is to say for images. */
  durationMs: number | null;
  /**
   * Pixel size of the current version. What a card shows in place of a
   * duration for an image, which has size but no length.
   */
  width: number | null;
  height: number | null;
  /** Processing state of the current version, so a card can say it is not ready. */
  processingStatus: AssetStatusDto | null;
  /** Why processing failed, in words, when it did. */
  processingError: string | null;
  /**
   * Whether the card can be watched right now.
   *
   * Not the same question as processingStatus. A version can be fully
   * processed and still have nothing to play: an HEVC master whose H.264
   * copies a worker has not made yet. That is a wait, not a fault, and the
   * screen has to be able to tell the two apart without knowing how the file
   * got that way.
   */
  playback: "ready" | "preparing" | "unplayable";
  /**
   * How the upload that makes this card's first version is going, while it
   * has none (D163): still on its way, being read on the server, or stopped
   * before it finished. Null once there is a version, for a link, and once the
   * upload has been forgotten. A state and not a percentage: how far it has got
   * is shown only to the person uploading, from their own browser.
   */
  uploadState: "uploading" | "processing" | "interrupted" | null;
  createdByName: string | null;
  /** Who uploaded it, so the delete rule can ask whether it is theirs. */
  createdById: string;
  /**
   * What deleting this card would take: its newest version, or all of it.
   *
   * Computed here rather than counted on screen, because the list of versions a
   * card carries is only the downloadable ones — a v2 still processing is
   * missing from it, and a card that thought it had one version would offer to
   * delete the lot.
   */
  deleteRemoves: "version" | "asset";
  internalReviewerIds: string[];
  clientReviewerIds: string[];
  /** Whether it is the viewer's turn to act on this. */
  isWaitingOnViewer: boolean;
  /** Whether this card can take another version of what it already is. */
  acceptsVersion: boolean;
  /**
   * Whether a new asset can be started from this card — a script, at any stage,
   * and nothing else. What it makes is an asset of its own, not a version here.
   */
  canStartAssets: boolean;
  /** The script this was made from, for grouping. Null on a script itself. */
  scriptVideoId: string | null;
  /**
   * Set on a card that is only a web address, opened in a new tab rather than
   * reviewed here (D154). `host` is what the card names it by.
   */
  link: { url: string; host: string } | null;
  /**
   * How the team scored it. The row shows `average`; the stars highlight
   * `mine`, which is the only part the viewer can change.
   */
  rating: { average: number | null; count: number; mine: number | null };
  unresolvedFeedbackCount: number;
  /** Set when the approval came from the deadline worker, not from a person. */
  isAutoApproved: boolean;
  /**
   * The deadline the stage it is at is running against, whichever stage that
   * is, and null when it is at none.
   *
   * Both review stages have one and both pass on their own — internal approval
   * hands the version to the client, client approval finishes it outright — so
   * a card that counted only the client's said nothing for the half of the
   * workflow where running out of time does the most.
   */
  reviewClock: {
    stage: "internal" | "client";
    dueAt: string;
    isOverdue: boolean;
    /**
     * How long was left when the server answered.
     *
     * The screen counts down from the browser's own clock, but it has to render
     * something before it has one — on the server, and again on the first pass
     * of hydration — and this is the honest number to render there. It is also
     * the clock that decides: the worker acts on the server's time, not on the
     * reader's.
     */
    msRemaining: number;
    /** The client has already answered, so nothing will approve itself. */
    hasResponded: boolean;
  } | null;
  /** Whoever the current stage is waiting on, by display name. */
  /** Who made the final approval; null when the worker did it. */
  approvedByName: string | null;
  waitingOnIds: string[];
  waitingOnNames: string[];

  updatedAt: string;
  createdAt: string;
}

export interface TagSummaryDto {
  id: string;
  name: string;
  color: string;
  videoCount: number;
  createdAt: string;
}

export interface ProjectMemberSummaryDto {
  id: string;
  userId: string;
  name: string;
  username: string | null;
  roles: ProjectRoleDto[];
  status: "active" | "suspended";
  isProjectAdmin: boolean;
  createdAt: string;
}

export interface InvitationSummaryDto {
  id: string;
  username: string;
  roles: ProjectRoleDto[];
  status: "invited" | "expired" | "accepted" | "revoked" | "declined";
  expiresAt: string;
  createdAt: string;
}

/**
 * An account a project's admin can pick when inviting somebody (D145).
 *
 * Who it is and what it signs in with, and nothing else about it: not its
 * roles elsewhere, not which projects it is in.
 */
export interface InviteCandidateDto {
  id: string;
  name: string;
  username: string;
  /** Already in this project, so listed but not offered. */
  isMember: boolean;
  /** An invitation made out to this name here is still open. */
  isInvited: boolean;
}

export interface ActivitySummaryDto {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  actorName: string;
  actorType: "user" | "guest" | "system";
  projectId: string | null;
  videoId: string | null;
  assetId: string | null;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface NotificationSummaryDto {
  id: string;
  type: string;
  title: string;
  body: string;
  href: string;
  actorName: string | null;
  projectId: string | null;
  videoId: string | null;
  isRead: boolean;
  createdAt: string;
}
