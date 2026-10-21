import "server-only";
import { ObjectId } from "mongodb";
import { AppError, conflict, ERROR_CODES, forbidden, notFound } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  assetsCollection,
  videosCollection,
  type AssetVersionDocument,
  type ClientReviewRequestDocument,
  type ProjectRole,
  type VideoDocument,
  type VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { recordActivity, type ActivityAction } from "@/server/activity/activity-service";
import { notify } from "@/server/notifications/notification-service";
import { hasInternalApproval, recordDecision } from "@/server/workflow/decision-service";
import {
  claimForAutoApproval,
  completeRequest,
  createClientReviewRequest,
  getActiveRequest,
  releaseAutoApprovalClaim,
} from "@/server/workflow/review-request-service";
import { formatReviewWindow } from "@/lib/format";
import {
  REVIEW_TIMEOUT_HOURS,
  evaluateTransition,
  transitionTarget,
  WORKFLOW_STATUS_LABELS,
  type WorkflowAction,
} from "@/server/workflow/transition-policy";
import { getVersion } from "@/server/videos/version-service";
import { projectRolesOf } from "@/server/permissions/permission-service";
import { clientReviewersToNotify, reviewersToNotify } from "@/server/workflow/stage-recipients";

/**
 * Orchestrates workflow transitions.
 *
 * Every transition follows the same shape:
 *   1. the pure policy decides whether it is allowed at all
 *   2. a conditional update applies it, guarded by `workflowRevision`, so two
 *      reviewers acting on the same stale screen cannot both win
 *   3. side effects (decision, request, activity, notification) are recorded
 *      with stable idempotency keys, so a retry adds nothing
 *
 * Side effects never throw back into the caller: the transition is already a
 * fact once step 2 succeeds, and losing a notification must not undo it.
 */

export interface TransitionActor {
  userId: string | null;
  roles: ProjectRole[];
  isProjectAdmin: boolean;
  isSystem?: boolean;
}

export interface TransitionInput {
  video: VideoDocument;
  version: AssetVersionDocument;
  action: WorkflowAction;
  actor: TransitionActor;
  note?: string | null;
  overrideReason?: string | null;
  /** Optimistic-concurrency token from the client. */
  expectedRevision?: number;
  /**
   * The already-claimed request, supplied by the deadline worker. Auto-approval
   * claims the request before transitioning, which takes it out of the active
   * set, so the original deadline has to be handed in rather than looked up.
   */
  claimedRequest?: ClientReviewRequestDocument;
}

export interface TransitionResult {
  version: AssetVersionDocument;
  previousStatus: VideoVersionWorkflowStatus;
  newStatus: VideoVersionWorkflowStatus;
  isOverride: boolean;
}

function actorForActivity(actor: TransitionActor) {
  if (actor.isSystem || !actor.userId) return { type: "system" as const };
  return { type: "user" as const, userId: actor.userId };
}

/**
 * Applies the status change with a conditional update.
 *
 * The filter pins both the current status and the revision, so the first writer
 * wins and everyone else gets a conflict rather than silently overwriting.
 */
async function applyStatusChange(
  version: AssetVersionDocument,
  nextStatus: VideoVersionWorkflowStatus,
  extraFields: Record<string, unknown>,
): Promise<AssetVersionDocument | null> {
  const assets = await assetsCollection();
  const now = new Date();

  const updated = await assets.findOneAndUpdate(
    {
      _id: version._id,
      workflowStatus: version.workflowStatus,
      workflowRevision: version.workflowRevision,
    },
    {
      $set: { workflowStatus: nextStatus, updatedAt: now, ...extraFields },
      $inc: { workflowRevision: 1 },
    },
    { returnDocument: "after" },
  );

  return updated as AssetVersionDocument | null;
}

export async function performTransition(input: TransitionInput): Promise<TransitionResult> {
  const { version, action, actor } = input;

  if (input.expectedRevision != null && input.expectedRevision !== version.workflowRevision) {
    throw conflict(
      ERROR_CODES.CONFLICT,
      "Người khác đã thao tác lên bản này trước. Tải lại trang để xem trạng thái hiện tại.",
    );
  }

  const internalApproved = await hasInternalApproval(version._id);

  const verdict = evaluateTransition({
    action,
    currentStatus: version.workflowStatus,
    actorRoles: actor.roles,
    isProjectAdmin: actor.isProjectAdmin,
    actorUserId: actor.userId,
    hasInternalApproval: internalApproved,
    isVersionPlayable: version.status === "ready",
    // The stage decides which list applies: an internal decision answers to the
    // internal reviewers, a client decision to the client reviewers.
    assignedReviewerIds:
      action === "client_approve" || action === "client_request_changes"
        ? input.video.clientReviewerIds
        : input.video.internalReviewerIds,
    overrideReason: input.overrideReason,
    isSystemActor: actor.isSystem,
  });

  if (!verdict.allowed) {
    // A role or state failure is a 403; a stale status is a 409.
    if (verdict.code === "INVALID_STATUS") {
      throw conflict(ERROR_CODES.CONFLICT, verdict.message);
    }
    throw forbidden(verdict.message);
  }

  const nextStatus = transitionTarget(action);
  const now = new Date();
  const previousStatus = version.workflowStatus;

  const extra: Record<string, unknown> = {};
  if (action === "submit_internal") {
    extra.internalSubmittedAt = now;
    // Written down here the way the client's request writes down its own: once
    // a review is counting, changing the policy must not move it.
    extra.internalTimeoutHours = REVIEW_TIMEOUT_HOURS;
  }
  if (action === "internal_approve" || action === "auto_approve_internal") {
    extra.internalApprovedAt = now;
    // Null when nobody decided it, which is how the record says so.
    extra.internalApprovedBy = action === "auto_approve_internal" ? null : actor.userId;
    extra.clientSubmittedAt = now;
  }
  if (action === "client_approve" || action === "auto_approve") {
    extra.clientApprovedAt = now;
    extra.clientApprovedBy = action === "auto_approve" ? null : actor.userId;
  }

  const updated = await applyStatusChange(version, nextStatus, extra);
  if (!updated) {
    throw conflict(
      ERROR_CODES.CONFLICT,
      "Bản này đã thay đổi trong lúc bạn đang quyết. Tải lại rồi thử lại.",
    );
  }

  await runSideEffects({
    input,
    updated,
    previousStatus,
    isOverride: verdict.isOverride,
    now,
  });

  logger.info({
    action: "workflow.transition",
    resourceId: idToString(version._id),
    userId: actor.userId ?? undefined,
    from: previousStatus,
    to: nextStatus,
    workflowAction: action,
    isOverride: verdict.isOverride,
  });

  return {
    version: updated,
    previousStatus,
    newStatus: nextStatus,
    isOverride: verdict.isOverride,
  };
}

interface SideEffectInput {
  input: TransitionInput;
  updated: AssetVersionDocument;
  previousStatus: VideoVersionWorkflowStatus;
  isOverride: boolean;
  now: Date;
}

async function runSideEffects(context: SideEffectInput): Promise<void> {
  const { input, updated, now, isOverride } = context;
  const { video, action, actor } = input;

  // Every side-effect key is derived from the version and its revision, so a
  // retried request lands on the same keys and writes nothing new.
  const attemptKey = `${updated.workflowRevision}`;
  const activityActor = actorForActivity(actor);
  const versionLabel = `v${updated.versionNumber}`;
  const baseHref = `/videos/${idToString(video._id)}?version=${idToString(updated._id)}`;

  try {
    switch (action) {
      case "submit_internal": {
        await recordActivity({
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actor: activityActor,
          action: "version.submitted_internal",
          entityType: "version",
          entityId: idToString(updated._id),
          summary: `Gửi ${versionLabel} của "${video.title}" đi duyệt nội bộ`,
          metadata: {
            versionNumber: updated.versionNumber,
            timeoutHours: updated.internalTimeoutHours ?? REVIEW_TIMEOUT_HOURS,
          },
          dedupeKey: `submit:${idToString(updated._id)}:${attemptKey}`,
        });

        await notify({
          recipientIds: await reviewersToNotify(
            video.projectId,
            video.internalReviewerIds,
            "review.internalDecision",
          ),
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actorId: actor.userId,
          type: "version.submitted_internal",
          title: "Sẵn sàng duyệt nội bộ",
          body: `${versionLabel} của "${video.title}" đang chờ bạn duyệt.`,
          href: baseHref,
          dedupeKey: `submit:${idToString(updated._id)}:${attemptKey}`,
        });
        break;
      }

      case "internal_request_changes": {
        await recordDecision({
          video,
          version: updated,
          stage: "internal",
          decision: isOverride ? "admin_override" : "changes_requested",
          note: input.note ?? input.overrideReason ?? null,
          decisionSource: "user",
          decidedBy: actor.userId,
          attemptKey,
        });

        await recordActivity({
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actor: activityActor,
          action: "review.internal_changes_requested",
          entityType: "review",
          entityId: idToString(updated._id),
          summary: `Yêu cầu sửa nội bộ với ${versionLabel} của "${video.title}"`,
          metadata: { versionNumber: updated.versionNumber },
          dedupeKey: `internal-changes:${idToString(updated._id)}:${attemptKey}`,
        });

        await notify({
          recipientIds: [
            updated.uploadedBy,
            ...(await reviewersToNotify(
              video.projectId,
              video.internalReviewerIds,
              "review.internalDecision",
            )),
          ],
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actorId: actor.userId,
          type: "review.internal_changes_requested",
          title: "Nội bộ yêu cầu sửa",
          body: `${versionLabel} của "${video.title}" cần sửa trước khi gửi cho khách.`,
          href: baseHref,
          dedupeKey: `internal-changes:${idToString(updated._id)}:${attemptKey}`,
        });
        break;
      }

      case "auto_approve_internal":
      case "internal_approve": {
        const isAutomatic = action === "auto_approve_internal";
        await recordDecision({
          video,
          version: updated,
          stage: "internal",
          decision: isAutomatic ? "auto_approved" : isOverride ? "admin_override" : "approved",
          note: isAutomatic
            ? "Tự động duyệt vì hết hạn mà nội bộ không quyết"
            : (input.note ?? input.overrideReason ?? null),
          decisionSource: isAutomatic ? "system" : "user",
          decidedBy: isAutomatic ? null : actor.userId,
          attemptKey,
        });

        // Internal approval is what hands the version to the client, so this is
        // where the deadline starts.
        const existing = await getActiveRequest(updated._id);
        const request =
          existing ??
          (await createClientReviewRequest({
            video,
            version: updated,
            requestedBy: actor.userId ?? "system",
            submittedAt: now,
          }));

        const assets = await assetsCollection();
        await assets.updateOne(
          { _id: updated._id },
          { $set: { activeClientReviewRequestId: request._id } },
        );

        await recordActivity({
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actor: activityActor,
          action: "review.sent_to_client",
          entityType: "review",
          entityId: idToString(updated._id),
          summary: `Duyệt nội bộ ${versionLabel} của "${video.title}" và gửi cho khách`,
          metadata: {
            versionNumber: updated.versionNumber,
            timeoutHours: request.timeoutHours,
            dueAt: request.dueAt.toISOString(),
          },
          dedupeKey: `sent-to-client:${idToString(updated._id)}:${attemptKey}`,
          clientVisible: true,
        });

        await notify({
          recipientIds: [
            ...(await clientReviewersToNotify(video.projectId, video.clientReviewerIds)),
            updated.uploadedBy,
          ],
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actorId: actor.userId,
          type: "review.sent_to_client",
          title: `Cần bạn duyệt — hạn ${formatReviewWindow(request.timeoutHours)}`,
          body: `${versionLabel} của "${video.title}" đã sẵn sàng để bạn duyệt. Nếu không có phản hồi trước ${request.dueAt.toISOString()} thì nó sẽ tự động được duyệt.`,
          href: baseHref,
          dedupeKey: `sent-to-client:${idToString(updated._id)}:${attemptKey}`,
        });
        break;
      }

      case "client_request_changes":
      case "client_approve": {
        const approved = action === "client_approve";
        // Decided by the project's admin, who holds no client role: the
        // client's decision, written down for them (D144). The decision record
        // already names who made it; the log and the notification say it in
        // words, so nobody reads "the client approved" over a decision the
        // client never touched.
        const forClient = !isOverride && !actor.roles.includes("client_reviewer");
        const request = await getActiveRequest(updated._id);
        if (request) {
          await completeRequest(request._id, approved ? "approved" : "changes_requested", now);
        }

        await recordDecision({
          video,
          version: updated,
          stage: "client",
          decision: isOverride ? "admin_override" : approved ? "approved" : "changes_requested",
          note: input.note ?? input.overrideReason ?? null,
          decisionSource: "user",
          decidedBy: actor.userId,
          attemptKey,
        });

        if (approved) await setApprovedVersion(video._id, updated._id);

        // An admin standing in for the client is a different fact from the
        // client deciding, and the decision record already distinguishes them.
        // The log said the same sentence for both, which is the one place it
        // matters most that they read differently.
        const activityAction: ActivityAction = isOverride
          ? "review.admin_override"
          : approved
            ? "review.client_approved"
            : "review.client_changes_requested";

        await recordActivity({
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actor: activityActor,
          action: activityAction,
          entityType: "review",
          entityId: idToString(updated._id),
          summary: isOverride
            ? `Quản trị viên thay khách ghi nhận ${approved ? "một lượt duyệt" : "một yêu cầu sửa"} trên ${versionLabel} của "${video.title}"`
            : forClient
              ? `Quản trị viên ${approved ? "duyệt" : "yêu cầu sửa"} thay khách ${versionLabel} của "${video.title}"`
              : approved
                ? `Khách đã duyệt ${versionLabel} của "${video.title}"`
                : `Khách yêu cầu sửa ${versionLabel} của "${video.title}"`,
          metadata: { versionNumber: updated.versionNumber },
          dedupeKey: `client-decision:${idToString(updated._id)}:${attemptKey}`,
          clientVisible: true,
        });

        await notify({
          recipientIds: [
            updated.uploadedBy,
            ...(await reviewersToNotify(
              video.projectId,
              video.internalReviewerIds,
              "review.internalDecision",
            )),
          ],
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actorId: actor.userId,
          type: approved ? "review.client_approved" : "review.client_changes_requested",
          title: forClient
            ? approved
              ? "Đã duyệt thay khách"
              : "Đã yêu cầu sửa thay khách"
            : approved
              ? "Khách đã duyệt"
              : "Khách yêu cầu sửa",
          body: forClient
            ? `${versionLabel} của "${video.title}" — quản trị viên đã ${approved ? "duyệt" : "yêu cầu sửa"} thay khách.`
            : `${versionLabel} của "${video.title}" — ${approved ? "khách đã duyệt" : "khách yêu cầu sửa"}.`,
          href: baseHref,
          dedupeKey: `client-decision:${idToString(updated._id)}:${attemptKey}`,
        });
        break;
      }

      case "auto_approve": {
        const request = input.claimedRequest ?? (await getActiveRequest(updated._id));

        await recordDecision({
          video,
          version: updated,
          stage: "client",
          decision: "auto_approved",
          note: "Tự động duyệt vì hết hạn mà khách không trả lời",
          decisionSource: "system",
          decidedBy: null,
          attemptKey,
          scheduledDueAt: request?.dueAt ?? null,
        });

        await setApprovedVersion(video._id, updated._id);

        await recordActivity({
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actor: { type: "system" },
          action: "review.auto_approved",
          entityType: "review",
          entityId: idToString(updated._id),
          summary: `Tự động duyệt ${versionLabel} của "${video.title}" vì khách không trả lời`,
          metadata: {
            versionNumber: updated.versionNumber,
            timeoutHours: request?.timeoutHours ?? null,
            dueAt: request?.dueAt.toISOString() ?? null,
            delayMs: request ? now.getTime() - request.dueAt.getTime() : null,
          },
          dedupeKey: `auto-approve:${idToString(updated._id)}`,
          clientVisible: true,
        });

        await notify({
          recipientIds: [
            ...(await clientReviewersToNotify(video.projectId, video.clientReviewerIds)),
            ...(await reviewersToNotify(
              video.projectId,
              video.internalReviewerIds,
              "review.internalDecision",
            )),
            updated.uploadedBy,
          ],
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actorId: null,
          type: "review.auto_approved",
          title: "Đã tự động duyệt",
          body: `${versionLabel} của "${video.title}" được tự động duyệt vì khách không phản hồi trước hạn.`,
          href: baseHref,
          dedupeKey: `auto-approve:${idToString(updated._id)}`,
        });
        break;
      }

      case "reopen": {
        await recordActivity({
          projectId: video.projectId,
          videoId: video._id,
          assetId: updated._id,
          actor: activityActor,
          action: "review.reopened",
          entityType: "review",
          entityId: idToString(updated._id),
          summary: `Mở lại ${versionLabel} của "${video.title}"`,
          metadata: {
            versionNumber: updated.versionNumber,
            reason: input.overrideReason ?? input.note ?? "",
            previousStatus: context.previousStatus,
          },
          dedupeKey: `reopen:${idToString(updated._id)}:${attemptKey}`,
        });
        break;
      }
    }
  } catch (error) {
    // The transition is already committed; a failed side effect must not undo
    // it. Reconciliation and the activity write path handle the gap.
    logger.error({
      action: "workflow.side_effect_failed",
      resourceId: idToString(updated._id),
      resultCode: error instanceof Error ? error.name : "unknown",
      workflowAction: action,
    });
  }
}

async function setApprovedVersion(videoId: ObjectId, assetId: ObjectId): Promise<void> {
  const videos = await videosCollection();
  await videos.updateOne(
    { _id: videoId },
    { $set: { approvedAssetId: assetId, updatedAt: new Date() } },
  );
}

/**
 * Auto-approval, called only by the deadline worker.
 *
 * Claims the request first: if the claim fails, the client responded or another
 * worker got there, and this run does nothing. If the claim succeeds but the
 * transition then fails, the claim is released so the next run can retry.
 */
/**
 * Approves an internal review that ran out of time, and hands it to the client.
 *
 * There is no request row to claim here as there is on the client side, so the
 * claim is the conditional update inside `performTransition`: it matches on the
 * status and the revision the version had when it was read, so a second worker
 * — or a reviewer deciding at the same moment — finds it already moved and this
 * returns false rather than approving twice.
 */
/**
 * Sends a version into internal review because it was uploaded (D143).
 *
 * There is no draft to sit in and no button to press: uploading is sending.
 * It is done as the person who uploaded it, with the roles they hold now, so
 * the record and the notifications read exactly as their own submission did —
 * and the policy still has its say. Somebody who could upload when they started
 * but may not submit by the time the file is processed leaves a draft rather
 * than a review nobody may have asked for.
 */
export async function submitOnUpload(assetId: ObjectId, userId: string): Promise<TransitionResult> {
  const version = await getVersion(assetId);
  const videos = await videosCollection();
  const video = await videos.findOne({ _id: version.videoId });
  if (!video) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

  const { roles, isProjectAdmin } = await projectRolesOf(video.projectId, userId);
  return performTransition({
    video,
    version,
    action: "submit_internal",
    actor: { userId, roles, isProjectAdmin },
  });
}

export async function autoApproveExpiredInternalReview(assetId: ObjectId): Promise<boolean> {
  const version = await getVersion(assetId);
  if (version.workflowStatus !== "pending_internal_review") return false;

  const videos = await videosCollection();
  const video = await videos.findOne({ _id: version.videoId });
  if (!video) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

  try {
    await performTransition({
      video,
      version,
      action: "auto_approve_internal",
      actor: { userId: null, roles: [], isProjectAdmin: false, isSystem: true },
    });
    return true;
  } catch (error) {
    // A reviewer got there first, or the version moved on. Not a failure.
    if (error instanceof AppError && error.status === 409) return false;
    throw error;
  }
}

export async function autoApproveExpiredRequest(
  requestId: ObjectId,
  assetId: ObjectId,
  now: Date,
): Promise<{ approved: boolean; reason?: string }> {
  const claimed = await claimForAutoApproval(requestId, now);
  if (!claimed) return { approved: false, reason: "not_claimable" };

  try {
    const version = await getVersion(assetId);
    const videos = await videosCollection();
    const video = await videos.findOne({ _id: version.videoId });
    if (!video) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

    await performTransition({
      video,
      version,
      action: "auto_approve",
      actor: { userId: null, roles: [], isProjectAdmin: false, isSystem: true },
      claimedRequest: claimed,
    });

    return { approved: true };
  } catch (error) {
    await releaseAutoApprovalClaim(requestId);
    logger.error({
      action: "workflow.auto_approve_failed",
      resourceId: idToString(assetId),
      resultCode: error instanceof AppError ? error.code : "unknown",
    });
    return { approved: false, reason: "transition_failed" };
  }
}

export function describeStatus(status: VideoVersionWorkflowStatus): string {
  return WORKFLOW_STATUS_LABELS[status];
}
