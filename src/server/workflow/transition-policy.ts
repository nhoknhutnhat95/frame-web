import type {
  ClientReviewRequestType,
  ProjectRole,
  VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import { mayUploadNewVersion } from "@/lib/video-versioning";

/**
 * The approval state machine, as pure functions.
 *
 * No database access here, so every rule below is asserted directly in unit
 * tests: which transitions exist, who may attempt them, and the two guards that
 * depend on record state rather than on role — a person cannot approve their
 * own upload, and a client cannot decide before internal review has passed.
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

export const CLIENT_REVIEW_TIMEOUT_HOURS: Record<ClientReviewRequestType, number> = {
  standard: 24,
  urgent: 5,
};

/**
 * How long internal review is given before it passes on its own.
 *
 * Passing it approves the version internally and hands it to the client, the
 * same as a reviewer clicking approve — after which the client's own deadline
 * starts and can approve it again with nobody having looked. That is the point
 * of the rule, and the cost of it: an unattended version can reach the client
 * and then be approved outright without a person opening it.
 *
 * The same two paces as the client stage. It was a flat 24 hours, which made
 * "urgent" mean a short deadline bolted onto the end of a long one: an urgent
 * asset could sit a full day waiting for an internal decision before its five
 * hours with the client even began.
 */
export const INTERNAL_REVIEW_TIMEOUT_HOURS: Record<ClientReviewRequestType, number> = {
  standard: 24,
  urgent: 5,
};

/**
 * The shortest internal review anybody can be given.
 *
 * The worker sweeps on one query and cannot ask each row for its own deadline
 * first, so it widens the net to this and then measures each candidate exactly.
 */
export const SHORTEST_INTERNAL_REVIEW_HOURS = Math.min(
  ...Object.values(INTERNAL_REVIEW_TIMEOUT_HOURS),
);

/** Just enough of a version to work out when its internal review runs out. */
export interface InternalReviewTiming {
  internalSubmittedAt: Date | null;
  /** Snapshotted at submit; absent on anything submitted before it was. */
  internalTimeoutHours?: number | null;
}

/**
 * When a version's internal review reads as late, or null if none is running.
 *
 * The hours are read from the version rather than from the table above, so a
 * change to the policy cannot move a deadline that is already counting — the
 * client's request has snapshotted its own hours for the same reason since it
 * was written. A version submitted before the pace was recorded ran under the
 * flat 24 hours, and that is the deadline it keeps.
 */
export function internalDueAtOf(version: InternalReviewTiming): Date | null {
  if (!version.internalSubmittedAt) return null;
  const hours = version.internalTimeoutHours ?? INTERNAL_REVIEW_TIMEOUT_HOURS.standard;
  return new Date(version.internalSubmittedAt.getTime() + hours * 60 * 60 * 1000);
}

export const CLIENT_REVIEW_TYPE_LABELS: Record<ClientReviewRequestType, string> = {
  standard: "Standard · 24h",
  urgent: "Urgent · 5h",
};

/** Hours before the deadline at which the reminder is sent. */
export const CLIENT_REVIEW_REMINDER_HOURS: Record<ClientReviewRequestType, number> = {
  standard: 4,
  urgent: 1,
};

export const DEFAULT_CLIENT_REVIEW_TYPE: ClientReviewRequestType = "standard";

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
  client_approve: {
    from: ["pending_client_review"],
    to: "approved",
    actorRoles: ["client_reviewer"],
    adminNeedsOverride: true,
  },
  client_request_changes: {
    from: ["pending_client_review"],
    to: "client_changes_requested",
    actorRoles: ["client_reviewer"],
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
  /** Who uploaded the version under review. */
  versionUploadedBy: string;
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
  | "SELF_APPROVAL"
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
 * for everyone, then role, then the two state-aware guards.
 */
export function evaluateTransition(check: TransitionCheck): TransitionVerdict {
  const rule = TRANSITIONS[check.action];

  if (!rule.from.includes(check.currentStatus)) {
    return {
      allowed: false,
      code: "INVALID_STATUS",
      message: `This version is ${check.currentStatus.replace(/_/g, " ")} and cannot accept that action`,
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
        message: "The system may only auto-approve",
      };
    }
    return { allowed: true, isOverride: false };
  }

  if (AUTOMATIC.includes(check.action)) {
    return {
      allowed: false,
      code: "ROLE_NOT_PERMITTED",
      message: "Auto-approval is performed by the system, not by a user",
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
      message: "Your role in this project does not allow that action",
    };
  }

  // A person may not sign off their own upload, even when they also hold the
  // reviewer role. An admin override cannot lift this either: it is the whole
  // point of a two-person check.
  const isSelfApproval =
    (check.action === "internal_approve" || check.action === "internal_request_changes") &&
    check.actorUserId != null &&
    check.actorUserId === check.versionUploadedBy;

  if (isSelfApproval) {
    return {
      allowed: false,
      code: "SELF_APPROVAL",
      message: "You cannot review a version you uploaded yourself",
    };
  }

  // A client decision is only meaningful once internal review has passed.
  if (
    (check.action === "client_approve" || check.action === "client_request_changes") &&
    !check.hasInternalApproval
  ) {
    return {
      allowed: false,
      code: "INTERNAL_APPROVAL_REQUIRED",
      message: "This version has not completed internal review",
    };
  }

  // Nothing to review if it cannot be played. Checked before the role guards
  // so the uploader gets the useful answer rather than a permissions one.
  if (check.action === "submit_internal" && check.isVersionPlayable === false) {
    return {
      allowed: false,
      code: "VERSION_NOT_PLAYABLE",
      message: "This version cannot be played, so there is nothing to review. Upload it again.",
    };
  }

  // Assignment narrows who decides. An admin may still step in, but that is an
  // override and needs a reason like any other.
  const isDecision =
    check.action === "internal_approve" ||
    check.action === "internal_request_changes" ||
    check.action === "client_approve" ||
    check.action === "client_request_changes";
  const assignees = check.assignedReviewerIds ?? [];
  const isUnassigned =
    isDecision &&
    !mayDecideAtStage({
      assignedReviewerIds: assignees,
      actorUserId: check.actorUserId,
      isProjectAdmin: false,
    });

  if (isUnassigned && !check.isProjectAdmin) {
    return {
      allowed: false,
      code: "NOT_ASSIGNED_REVIEWER",
      message: "This is assigned to someone else for this stage",
    };
  }

  const needsOverride = isOverride || (isUnassigned && check.isProjectAdmin);

  if (needsOverride) {
    const reason = check.overrideReason?.trim() ?? "";
    if (reason.length < OVERRIDE_REASON_MIN || reason.length > OVERRIDE_REASON_MAX) {
      return {
        allowed: false,
        code: "OVERRIDE_REASON_REQUIRED",
        message: `An override needs a reason between ${OVERRIDE_REASON_MIN} and ${OVERRIDE_REASON_MAX} characters`,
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
export function computeDueAt(submittedAt: Date, requestType: ClientReviewRequestType): Date {
  const hours = CLIENT_REVIEW_TIMEOUT_HOURS[requestType];
  return new Date(submittedAt.getTime() + hours * 60 * 60 * 1000);
}

export function computeReminderAt(submittedAt: Date, requestType: ClientReviewRequestType): Date {
  const dueAt = computeDueAt(submittedAt, requestType);
  const lead = CLIENT_REVIEW_REMINDER_HOURS[requestType] * 60 * 60 * 1000;
  return new Date(dueAt.getTime() - lead);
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

/** Versions a client reviewer is permitted to see at all. */
export function isClientVisibleStatus(status: VideoVersionWorkflowStatus): boolean {
  return (
    status === "pending_client_review" ||
    status === "client_changes_requested" ||
    status === "approved" ||
    status === "superseded"
  );
}

/** A version under review is read-only for its file and content metadata. */
export function isVersionLocked(status: VideoVersionWorkflowStatus): boolean {
  return status === "pending_internal_review" || status === "pending_client_review";
}

export const WORKFLOW_STATUS_LABELS: Record<VideoVersionWorkflowStatus, string> = {
  draft: "Draft",
  pending_internal_review: "Internal review",
  internal_changes_requested: "Internal changes requested",
  pending_client_review: "Client review",
  client_changes_requested: "Client changes requested",
  approved: "Approved",
  superseded: "Superseded",
  archived: "Archived",
};
