import type { ProjectRole, VideoVersionWorkflowStatus } from "@/server/db/collections";
import { mayUploadNewVersion } from "@/lib/video-versioning";
import { REVIEW_TIMEOUT_HOURS } from "@/lib/review-window";

/**
 * The approval state machine, as pure functions.
 *
 * No database access here, so every rule below is asserted directly in unit
 * tests: which transitions exist, who may attempt them, and the guards that
 * depend on record state rather than on role — a client cannot decide before
 * internal review has passed, and a named reviewer is the only one who
 * decides at their stage.
 */

export type WorkflowAction =
  | "submit_internal"
  | "internal_approve"
  | "internal_request_changes"
  | "client_approve"
  | "client_request_changes"
  | "auto_approve"
  | "auto_approve_internal"
  | "reopen";

// Three days a stage, with nothing to choose; see `review-window` (D142).
export { REVIEW_TIMEOUT_HOURS };

/** Just enough of a version to work out when its internal review runs out. */
export interface InternalReviewTiming {
  internalSubmittedAt: Date | null;
  /** Snapshotted at submit; absent on anything submitted before it was. */
  internalTimeoutHours?: number | null;
}

/**
 * When a version's internal review reads as late, or null if none is running.
 *
 * The hours are read from the version rather than from the rule above, so a
 * change to the policy cannot move a deadline that is already counting — the
 * client's request has snapshotted its own hours for the same reason since it
 * was written. A version with no hours recorded is read as running under
 * today's rule.
 */
export function internalDueAtOf(version: InternalReviewTiming): Date | null {
  if (!version.internalSubmittedAt) return null;
  const hours = version.internalTimeoutHours ?? REVIEW_TIMEOUT_HOURS;
  return new Date(version.internalSubmittedAt.getTime() + hours * 60 * 60 * 1000);
}

/** Hours before the client's deadline at which they are reminded. */
export const CLIENT_REVIEW_REMINDER_HOURS = 4;

interface TransitionRule {
  from: readonly VideoVersionWorkflowStatus[];
  to: VideoVersionWorkflowStatus;
  /** Roles that may attempt this action, before state-aware guards apply. */
  actorRoles: readonly (ProjectRole | "system")[];
  /**
   * Whether a workspace admin without the role must state a reason.
   *
   * True for the four review decisions: an admin stepping into a reviewer's
   * place is an exception worth recording. False for the ordinary actions an
   * admin performs as part of running the workspace — submitting their own
   * content is not an override of anything.
   */
  adminNeedsOverride: boolean;
}

const TRANSITIONS: Record<WorkflowAction, TransitionRule> = {
  submit_internal: {
    from: ["draft", "internal_changes_requested", "client_changes_requested"],
    to: "pending_internal_review",
    actorRoles: ["content_creator", "project_admin"],
    adminNeedsOverride: false,
  },
  internal_approve: {
    from: ["pending_internal_review"],
    to: "pending_client_review",
    actorRoles: ["internal_reviewer", "project_admin"],
    adminNeedsOverride: true,
  },
  internal_request_changes: {
    from: ["pending_internal_review"],
    to: "internal_changes_requested",
    actorRoles: ["internal_reviewer", "project_admin"],
    adminNeedsOverride: true,
  },
  // The project's admin decides here as the client's reviewers do (D144).
  client_approve: {
    from: ["pending_client_review"],
    to: "approved",
    actorRoles: ["client_reviewer", "project_admin"],
    adminNeedsOverride: true,
  },
  client_request_changes: {
    from: ["pending_client_review"],
    to: "client_changes_requested",
    actorRoles: ["client_reviewer", "project_admin"],
    adminNeedsOverride: true,
  },
  auto_approve: {
    from: ["pending_client_review"],
    to: "approved",
    actorRoles: ["system"],
    adminNeedsOverride: false,
  },
  auto_approve_internal: {
    from: ["pending_internal_review"],
    to: "pending_client_review",
    actorRoles: ["system"],
    adminNeedsOverride: false,
  },
  reopen: {
    from: ["approved", "client_changes_requested", "internal_changes_requested"],
    to: "draft",
    actorRoles: ["project_admin"],
    // Reopen already demands a reason at the route, and only admins can do it.
    adminNeedsOverride: false,
  },
};

export function transitionTarget(action: WorkflowAction): VideoVersionWorkflowStatus {
  return TRANSITIONS[action].to;
}

export function allowedFromStatuses(action: WorkflowAction): readonly VideoVersionWorkflowStatus[] {
  return TRANSITIONS[action].from;
}

export function isStatusTransitionAllowed(
  action: WorkflowAction,
  from: VideoVersionWorkflowStatus,
): boolean {
  return TRANSITIONS[action].from.includes(from);
}

/**
 * Whether this person may make a decision at a stage.
 *
 * Assignment narrows the field, it does not create the permission: a video
 * that names nobody is open to anyone holding the role, which is the state
 * every video is in until somebody sets reviewers. The review screen decides
 * whether to draw the buttons from this same function, because a screen that
 * hid a button the server would have honoured is indistinguishable from not
 * having the permission at all.
 */
export function mayDecideAtStage(input: {
  assignedReviewerIds: readonly string[];
  actorUserId: string | null;
  isProjectAdmin: boolean;
}): boolean {
  if (input.assignedReviewerIds.length === 0) return true;
  if (input.isProjectAdmin) return true;
  return input.actorUserId != null && input.assignedReviewerIds.includes(input.actorUserId);
}

export interface TransitionCheck {
  action: WorkflowAction;
  currentStatus: VideoVersionWorkflowStatus;
  /** Roles the actor holds in the project. */
  actorRoles: readonly ProjectRole[];
  /** Workspace owner/admin, who may override with a reason. */
  isProjectAdmin: boolean;
  actorUserId: string | null;
  /** Whether this version already carries a valid internal approval. */
  hasInternalApproval: boolean;
  /**
   * Whether the file itself is playable.
   *
   * A rejected upload is still a version — that is how the reason it was
   * rejected reaches the screen — but sending one for review would waste a
   * reviewer's time on something that cannot start.
   */
  isVersionPlayable?: boolean;
  /**
   * Reviewers named on the video for the stage this action belongs to.
   *
   * Empty means the video names nobody, and anyone holding the role may act —
   * assignment narrows the field, it does not create the permission. Once a
   * name is on the video, only that person decides.
   */
  assignedReviewerIds?: readonly string[];
  /** Present when the actor is deliberately overriding, with a stated reason. */
  overrideReason?: string | null;
  /** Only the deadline worker sets this. */
  isSystemActor?: boolean;
}

export type TransitionVerdict =
  | { allowed: true; isOverride: boolean }
  | { allowed: false; code: TransitionDenialCode; message: string };

export type TransitionDenialCode =
  | "INVALID_STATUS"
  | "ROLE_NOT_PERMITTED"
  | "INTERNAL_APPROVAL_REQUIRED"
  | "VERSION_NOT_PLAYABLE"
  | "NOT_ASSIGNED_REVIEWER"
  | "OVERRIDE_REASON_REQUIRED";

export const OVERRIDE_REASON_MIN = 10;
export const OVERRIDE_REASON_MAX = 500;

/**
 * The single place that answers "may this actor make this transition now".
 *
 * Order matters: status is checked first so a stale request fails the same way
 * for everyone, then role, then the state-aware guards.
 */
export function evaluateTransition(check: TransitionCheck): TransitionVerdict {
  const rule = TRANSITIONS[check.action];

  if (!rule.from.includes(check.currentStatus)) {
    return {
      allowed: false,
      code: "INVALID_STATUS",
      message: `Bản này đang ở trạng thái "${WORKFLOW_STATUS_LABELS[check.currentStatus]}" nên không nhận được thao tác đó`,
    };
  }

  // The two things a deadline passing can do, and the only two the worker may
  // do at all. Each is refused to a person for the same reason it is allowed to
  // the system: nobody decided, and the record must not name somebody.
  const AUTOMATIC: readonly WorkflowAction[] = ["auto_approve", "auto_approve_internal"];

  if (check.isSystemActor) {
    if (!AUTOMATIC.includes(check.action)) {
      return {
        allowed: false,
        code: "ROLE_NOT_PERMITTED",
        message: "Hệ thống chỉ được phép tự động duyệt",
      };
    }
    return { allowed: true, isOverride: false };
  }

  if (AUTOMATIC.includes(check.action)) {
    return {
      allowed: false,
      code: "ROLE_NOT_PERMITTED",
      message: "Việc tự động duyệt do hệ thống thực hiện, không phải do người dùng",
    };
  }

  const hasRole = check.actorRoles.some((role) => rule.actorRoles.includes(role));
  // An admin performing an ordinary action acts natively; only a review
  // decision made without the role counts as an override.
  const isOverride = !hasRole && check.isProjectAdmin && rule.adminNeedsOverride;

  if (!hasRole && !check.isProjectAdmin) {
    return {
      allowed: false,
      code: "ROLE_NOT_PERMITTED",
      message: "Vai trò của bạn trong dự án này không cho phép làm việc đó",
    };
  }

  // There was a two-person check here: whoever uploaded a version could not
  // decide on it, even holding the reviewer role, and no override lifted it.
  // It is gone by decision. Holding `review.internalDecision` is now the whole
  // question at this stage, so a small team where the editor is also the
  // reviewer is not stuck waiting for a second pair of eyes that does not
  // exist. What still narrows the field is assignment, below: once a video
  // names its internal reviewers, only they decide, and naming somebody other
  // than the uploader is how a team that wants two people gets two people.

  // A client decision is only meaningful once internal review has passed.
  if (
    (check.action === "client_approve" || check.action === "client_request_changes") &&
    !check.hasInternalApproval
  ) {
    return {
      allowed: false,
      code: "INTERNAL_APPROVAL_REQUIRED",
      message: "Bản này chưa qua xong vòng duyệt nội bộ",
    };
  }

  // Nothing to review if it cannot be played. Checked before the role guards
  // so the uploader gets the useful answer rather than a permissions one.
  if (check.action === "submit_internal" && check.isVersionPlayable === false) {
    return {
      allowed: false,
      code: "VERSION_NOT_PLAYABLE",
      message: "Bản này không phát được nên không có gì để duyệt. Hãy tải lên lại.",
    };
  }

  // Assignment narrows who decides. An admin may still step in, but at the
  // internal stage that is an override and needs a reason like any other. At
  // the client's it is not (D144): the admin is writing down a decision the
  // client made somewhere else, whoever the stage names, and asking them why
  // every time would only teach them to type something.
  const isClientDecision =
    check.action === "client_approve" || check.action === "client_request_changes";
  const isDecision =
    check.action === "internal_approve" ||
    check.action === "internal_request_changes" ||
    isClientDecision;
  const assignees = check.assignedReviewerIds ?? [];
  const isUnassigned =
    isDecision &&
    !(isClientDecision && check.isProjectAdmin) &&
    !mayDecideAtStage({
      assignedReviewerIds: assignees,
      actorUserId: check.actorUserId,
      isProjectAdmin: false,
    });

  if (isUnassigned && !check.isProjectAdmin) {
    return {
      allowed: false,
      code: "NOT_ASSIGNED_REVIEWER",
      message: "Ở vòng này việc được giao cho người khác",
    };
  }

  const needsOverride = isOverride || (isUnassigned && check.isProjectAdmin);

  if (needsOverride) {
    const reason = check.overrideReason?.trim() ?? "";
    if (reason.length < OVERRIDE_REASON_MIN || reason.length > OVERRIDE_REASON_MAX) {
      return {
        allowed: false,
        code: "OVERRIDE_REASON_REQUIRED",
        message: `Việc can thiệp cần một lý do dài từ ${OVERRIDE_REASON_MIN} tới ${OVERRIDE_REASON_MAX} ký tự`,
      };
    }
  }

  return { allowed: true, isOverride: needsOverride };
}

/**
 * Deadline arithmetic, in elapsed UTC hours.
 *
 * Deliberately naive about calendars: evenings, weekends and holidays all
 * count, which is what the product rule says. A business-hours calendar is
 * explicitly out of scope.
 */
export function computeDueAt(submittedAt: Date): Date {
  return new Date(submittedAt.getTime() + REVIEW_TIMEOUT_HOURS * 60 * 60 * 1000);
}

/**
 * When the client is reminded: a fixed lead before the deadline the request
 * already holds, rather than one worked out again from when it was sent, so
 * the reminder follows the deadline even if the rule has moved since.
 */
export function computeReminderAt(dueAt: Date): Date {
  return new Date(dueAt.getTime() - CLIENT_REVIEW_REMINDER_HOURS * 60 * 60 * 1000);
}

export function isOverdue(dueAt: Date, now: Date): boolean {
  return dueAt.getTime() <= now.getTime();
}

/**
 * Statuses a creator may build a new version from.
 *
 * The rule itself lives in `@/lib/video-versioning`, where the dialog and the
 * card menu read it too; this is the server's way in. Keeping a second copy
 * here is how the screen ends up offering what the request then refuses.
 */
export function canCreateNewVersionFrom(status: VideoVersionWorkflowStatus): boolean {
  return mayUploadNewVersion(status);
}

/** Just enough of a version to say whether a client has had it. */
export interface ClientReach {
  workflowStatus: VideoVersionWorkflowStatus;
  /** When it was handed to the client; null if it never was. */
  clientSubmittedAt?: Date | string | null;
}

/**
 * Whether a client has been shown this version (D148).
 *
 * The status says so for a version still in play. A superseded one needs the
 * record of its hand-off, because being replaced says nothing about how far it
 * had got: a cut the internal reviewers turned down is superseded too, and
 * reading every superseded version as the client's let a client open one they
 * were never sent. A version an admin reopened is a draft again, but the
 * client had it, and it stays theirs to look at while the team works on it.
 */
export function hasReachedClient(version: ClientReach): boolean {
  switch (version.workflowStatus) {
    case "pending_client_review":
    case "client_changes_requested":
    case "approved":
      return true;
    case "superseded":
    case "draft":
      return version.clientSubmittedAt != null;
    default:
      return false;
  }
}

/**
 * The version a client is shown as a video's own, and whether the team is
 * working on a newer one meanwhile (D148).
 *
 * The newest version that reached them. While a newer one is still in the
 * team's hands — uploaded and in internal review, or sent back there — the
 * one the client asked changes on stays theirs to look at and comment on,
 * marked as being revised. It used to vanish, and the whole video with it,
 * until the next version reached them.
 */
export function clientViewOf<T extends ClientReach>(
  versionsNewestFirst: readonly T[],
): { version: T; isBeingRevised: boolean } | null {
  const version = versionsNewestFirst.find(hasReachedClient);
  if (!version) return null;
  return {
    version,
    // Live at the client's stage is the only state that is not "being
    // revised": replaced, or reopened, the work has gone back to the team.
    isBeingRevised: version.workflowStatus === "superseded" || version.workflowStatus === "draft",
  };
}

/** A version under review is read-only for its file and content metadata. */
export function isVersionLocked(status: VideoVersionWorkflowStatus): boolean {
  return status === "pending_internal_review" || status === "pending_client_review";
}

export const WORKFLOW_STATUS_LABELS: Record<VideoVersionWorkflowStatus, string> = {
  draft: "Nháp",
  pending_internal_review: "Duyệt nội bộ",
  internal_changes_requested: "Nội bộ yêu cầu sửa",
  pending_client_review: "Khách duyệt",
  client_changes_requested: "Khách yêu cầu sửa",
  approved: "Đã duyệt",
  superseded: "Đã thay thế",
  archived: "Đã lưu trữ",
};
