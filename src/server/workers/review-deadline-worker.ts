import "server-only";
import { logger } from "@/lib/logger";
import {
  videosCollection,
  workerHeartbeatsCollection,
  type ClientReviewRequestDocument,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { notify } from "@/server/notifications/notification-service";
import {
  cancelStaleRequest,
  findDueInternalReviews,
  findDueRequests,
  findInconsistentRequests,
  findRequestsNeedingReminder,
} from "@/server/workflow/review-request-service";
import {
  autoApproveExpiredInternalReview,
  autoApproveExpiredRequest,
} from "@/server/workflow/workflow-service";
import {
  CLIENT_REVIEW_TIMEOUT_HOURS,
  CLIENT_REVIEW_TYPE_LABELS,
  INTERNAL_REVIEW_TIMEOUT_HOURS,
  internalDueAtOf,
} from "@/server/workflow/transition-policy";
import { recordHeartbeat } from "@/server/workers/heartbeat";
import { isPaused } from "@/server/workers/worker-control";
import { reviewersToNotify } from "@/server/workflow/stage-recipients";

/**
 * Deadline worker.
 *
 * Auto-approves reviews that reached their deadline without a decision — the
 * client's, and the internal one before it — sends the reminder that precedes
 * the client's, and closes requests left inconsistent with their version.
 *
 * Safe to run in several processes at once: every state change goes through an
 * atomic claim, so the same request cannot be approved twice. Safe to restart:
 * it works from stored deadlines, so anything that fell due during downtime is
 * picked up on the next pass rather than being silently skipped.
 */

export const WORKER_ID = "review-deadline-worker";
const BATCH_SIZE = 25;

export interface WorkerRunResult {
  scanned: number;
  autoApproved: number;
  /** Internal reviews that passed on their own, which is a separate rule. */
  internalAutoApproved: number;
  skipped: number;
  remindersSent: number;
  reconciled: number;
  failed: number;
  /** Worst observed lag between a deadline and this run, in milliseconds. */
  maxDelayMs: number;
}

export async function runDeadlinePass(now: Date = new Date()): Promise<WorkerRunResult> {
  const result: WorkerRunResult = {
    scanned: 0,
    autoApproved: 0,
    internalAutoApproved: 0,
    skipped: 0,
    remindersSent: 0,
    reconciled: 0,
    failed: 0,
    maxDelayMs: 0,
  };

  // Read every pass, before anything is claimed. An administrator turning this
  // off wants the next turn to be quiet, not the next restart — and a heartbeat
  // still goes out, because a paused worker and a dead one must not look the
  // same on the page that reports both.
  if (await isPaused(WORKER_ID)) {
    await writeHeartbeat(now, result, "paused");
    return result;
  }

  /* --- Overdue requests ------------------------------------------------- */

  const due = await findDueRequests(now, BATCH_SIZE);
  result.scanned = due.length;

  for (const request of due) {
    const delay = now.getTime() - request.dueAt.getTime();
    if (delay > result.maxDelayMs) result.maxDelayMs = delay;

    try {
      const outcome = await autoApproveExpiredRequest(request._id, request.assetId, now);
      if (outcome.approved) result.autoApproved += 1;
      else result.skipped += 1;
    } catch (error) {
      // One bad request must not stop the rest of the batch.
      result.failed += 1;
      logger.error({
        action: "worker.auto_approve_error",
        resourceId: idToString(request._id),
        resultCode: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  /* --- Internal reviews that ran out of time ----------------------------- */

  const dueInternal = await findDueInternalReviews(now, BATCH_SIZE);
  result.scanned += dueInternal.length;

  for (const version of dueInternal) {
    // How far past its own deadline this one got, which is the number the
    // health check watches: it measures the worker's lag, so it has to be read
    // against the deadline that version was actually given.
    const dueAt = internalDueAtOf(version);
    if (dueAt) {
      const delay = now.getTime() - dueAt.getTime();
      if (delay > result.maxDelayMs) result.maxDelayMs = delay;
    }

    try {
      const approved = await autoApproveExpiredInternalReview(version._id);
      if (approved) result.internalAutoApproved += 1;
      else result.skipped += 1;
    } catch (error) {
      result.failed += 1;
      logger.error({
        action: "worker.internal_auto_approve_error",
        resourceId: idToString(version._id),
        resultCode: error instanceof Error ? error.name : "unknown",
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /* --- Reminders --------------------------------------------------------- */

  const reminders = await findRequestsNeedingReminder(now, BATCH_SIZE);
  for (const request of reminders) {
    try {
      const sent = await sendReminder(request, now);
      result.remindersSent += sent;
    } catch (error) {
      logger.error({
        action: "worker.reminder_error",
        resourceId: idToString(request._id),
        resultCode: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  /* --- Reconciliation ---------------------------------------------------- */

  // A request can only be pending while its version sits in client review.
  // Anything else is closed rather than approved: approving a version in the
  // wrong state would be worse than leaving it for a human.
  const inconsistent = await findInconsistentRequests(BATCH_SIZE);
  for (const { request, versionStatus } of inconsistent) {
    await cancelStaleRequest(
      request._id,
      `Phiên bản đang ở trạng thái ${versionStatus ?? "không còn"}, nên yêu cầu này không còn giá trị`,
    );
    result.reconciled += 1;
    logger.warn({
      action: "worker.reconciled_request",
      resourceId: idToString(request._id),
      resultCode: versionStatus ?? "missing",
    });
  }

  await writeHeartbeat(now, result);

  logger.info({
    action: "worker.deadline_pass",
    scanned: result.scanned,
    autoApproved: result.autoApproved,
    skipped: result.skipped,
    remindersSent: result.remindersSent,
    reconciled: result.reconciled,
    failed: result.failed,
    maxDelayMs: result.maxDelayMs,
  });

  return result;
}

async function sendReminder(request: ClientReviewRequestDocument, now: Date): Promise<number> {
  const videos = await videosCollection();
  const video = await videos.findOne({ _id: request.videoId });
  if (!video) return 0;

  const hoursLeft = Math.max(0, (request.dueAt.getTime() - now.getTime()) / (60 * 60 * 1000));

  // The dedupe key is per request, so repeated passes send this exactly once.
  return notify({
    recipientIds: await reviewersToNotify(
      request.projectId,
      video.clientReviewerIds,
      "review.clientDecision",
    ),
    projectId: request.projectId,
    videoId: request.videoId,
    assetId: request.assetId,
    actorId: null,
    type: "review.deadline_reminder",
    title: `Sắp hết hạn duyệt — ${CLIENT_REVIEW_TYPE_LABELS[request.requestType]}`,
    body: `"${video.title}" sẽ được tự duyệt sau khoảng ${hoursLeft.toFixed(1)} giờ nữa nếu không có phản hồi.`,
    href: `/videos/${idToString(request.videoId)}?version=${idToString(request.assetId)}`,
    dedupeKey: `reminder:${idToString(request._id)}`,
  });
}

/**
 * The deadlines this process is enforcing, as it loaded them.
 *
 * Read from the policy rather than written out again, so the heartbeat cannot
 * claim a rule the same process is not actually using. What makes it worth
 * reporting is that a worker holds the code it started with: once these stop
 * matching the server's, a version goes past its deadline and nothing happens.
 */
function loadedRules(): Record<string, number> {
  return {
    internalStandardHours: INTERNAL_REVIEW_TIMEOUT_HOURS.standard,
    internalUrgentHours: INTERNAL_REVIEW_TIMEOUT_HOURS.urgent,
    clientStandardHours: CLIENT_REVIEW_TIMEOUT_HOURS.standard,
    clientUrgentHours: CLIENT_REVIEW_TIMEOUT_HOURS.urgent,
  };
}

async function writeHeartbeat(now: Date, result: WorkerRunResult, state?: "paused"): Promise<void> {
  await recordHeartbeat({
    workerId: WORKER_ID,
    now,
    result: state ?? (result.failed > 0 ? "partial" : "ok"),
    counters: {
      scanned: result.scanned,
      autoApproved: result.autoApproved,
      internalAutoApproved: result.internalAutoApproved,
      remindersSent: result.remindersSent,
      reconciled: result.reconciled,
      failed: result.failed,
    },
    rules: loadedRules(),
    intervalSeconds: Number(process.env.REVIEW_DEADLINE_INTERVAL_SECONDS ?? 45),
  });
}

export interface WorkerHealth {
  status: "ok" | "stale" | "unknown";
  lastRunAt: string | null;
  lastResult: string | null;
}

/**
 * Health of the worker, for /api/health.
 *
 * Reports state only: no hostnames, connection strings or internal paths.
 */
export async function getWorkerHealth(
  maxAgeMs = 5 * 60 * 1000,
  now: Date = new Date(),
): Promise<WorkerHealth> {
  try {
    const heartbeats = await workerHeartbeatsCollection();
    const heartbeat = await heartbeats.findOne({ _id: WORKER_ID });
    if (!heartbeat) return { status: "unknown", lastRunAt: null, lastResult: null };

    const age = now.getTime() - heartbeat.lastRunAt.getTime();
    return {
      status: age <= maxAgeMs ? "ok" : "stale",
      lastRunAt: heartbeat.lastRunAt.toISOString(),
      lastResult: heartbeat.lastResult,
    };
  } catch {
    return { status: "unknown", lastRunAt: null, lastResult: null };
  }
}
