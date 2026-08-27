import "server-only";
import { ObjectId } from "mongodb";
import { conflict, ERROR_CODES, notFound } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  assetsCollection,
  reviewRequestsCollection,
  type AssetVersionDocument,
  type ClientReviewRequestDocument,
  type ClientReviewRequestType,
  type VideoDocument,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import {
  CLIENT_REVIEW_TIMEOUT_HOURS,
  SHORTEST_INTERNAL_REVIEW_HOURS,
  computeDueAt,
  computeReminderAt,
  internalDueAtOf,
} from "@/server/workflow/transition-policy";

/**
 * Client review requests.
 *
 * Each hand-off to the client creates its own request row holding the type, the
 * absolute deadline and the response state. The deadline is never re-derived
 * from `updatedAt`: it is written once, at submit time, from the server clock,
 * and stays immutable so history cannot drift.
 */

export interface CreateReviewRequestInput {
  video: VideoDocument;
  version: AssetVersionDocument;
  requestType: ClientReviewRequestType;
  requestedBy: string;
  submittedAt: Date;
}

export async function createClientReviewRequest(
  input: CreateReviewRequestInput,
): Promise<ClientReviewRequestDocument> {
  const requests = await reviewRequestsCollection();

  // Request numbers are per asset, so a reissue is visibly a second attempt.
  const previous = await requests
    .find({ assetId: input.version._id })
    .sort({ requestNumber: -1 })
    .limit(1)
    .toArray();
  const requestNumber = (previous[0]?.requestNumber ?? 0) + 1;

  const timeoutHours = CLIENT_REVIEW_TIMEOUT_HOURS[input.requestType];
  const document: ClientReviewRequestDocument = {
    _id: new ObjectId(),
    projectId: input.video.projectId,
    videoId: input.video._id,
    assetId: input.version._id,
    requestNumber,

    requestType: input.requestType,
    // Snapshot of today's rule; a future policy change must not rewrite history.
    timeoutHours,
    status: "pending",

    requestedBy: input.requestedBy,
    submittedAt: input.submittedAt,
    dueAt: computeDueAt(input.submittedAt, input.requestType),
    firstClientResponseAt: null,
    completedAt: null,
    autoApprovedAt: null,

    cancelledBy: null,
    cancelledAt: null,
    cancellationReason: null,

    workflowRevisionAtSubmit: input.version.workflowRevision,
    createdAt: input.submittedAt,
    updatedAt: input.submittedAt,
  };

  await requests.insertOne(document);

  logger.info({
    action: "review.request.create",
    resourceId: idToString(document._id),
    userId: input.requestedBy,
    requestType: input.requestType,
    timeoutHours,
  });

  return document;
}

export async function getActiveRequest(
  assetId: ObjectId,
): Promise<ClientReviewRequestDocument | null> {
  const requests = await reviewRequestsCollection();
  return requests.findOne(
    { assetId, status: { $in: ["pending", "responded"] } },
    { sort: { requestNumber: -1 } },
  );
}

/**
 * The most recent request for a version, whatever its outcome.
 *
 * Distinct from {@link getActiveRequest}: once a request completes it stops
 * being active, but the screen still has to say *how* it completed — an
 * auto-approval and a client approval both leave the version `approved`, and
 * conflating them would hide that nobody actually looked at it.
 */
export async function getLatestRequest(
  assetId: ObjectId,
): Promise<ClientReviewRequestDocument | null> {
  const requests = await reviewRequestsCollection();
  return requests.findOne({ assetId }, { sort: { requestNumber: -1 } });
}

export async function getRequest(requestId: ObjectId): Promise<ClientReviewRequestDocument> {
  const requests = await reviewRequestsCollection();
  const request = await requests.findOne({ _id: requestId });
  if (!request) throw notFound(ERROR_CODES.NOT_FOUND, "Review request not found");
  return request;
}

/**
 * Records the client's first response, which stops the auto-approval clock.
 *
 * The conditional update is the whole mechanism: only a request still `pending`
 * flips to `responded`, so if the deadline worker has already claimed it this
 * returns false and the caller knows auto-approval won the race.
 */
export async function markClientResponded(
  requestId: ObjectId,
  respondedAt: Date,
): Promise<boolean> {
  const requests = await reviewRequestsCollection();
  const result = await requests.updateOne(
    { _id: requestId, status: "pending" },
    {
      $set: {
        status: "responded",
        firstClientResponseAt: respondedAt,
        updatedAt: respondedAt,
      },
    },
  );

  if (result.modifiedCount > 0) {
    logger.info({ action: "review.request.responded", resourceId: idToString(requestId) });
    return true;
  }
  return false;
}

/**
 * Closes a request with the client's decision.
 *
 * Accepts both `pending` and `responded`: a client who comments and then
 * decides is the normal path, and a client who decides without commenting is
 * equally valid.
 */
export async function completeRequest(
  requestId: ObjectId,
  status: "approved" | "changes_requested",
  completedAt: Date,
): Promise<boolean> {
  const requests = await reviewRequestsCollection();
  const result = await requests.updateOne(
    { _id: requestId, status: { $in: ["pending", "responded"] } },
    { $set: { status, completedAt, updatedAt: completedAt } },
  );
  return result.modifiedCount > 0;
}

/**
 * Atomically claims a request for auto-approval.
 *
 * Only a still-`pending` request past its deadline can be claimed, so a client
 * response arriving in the same instant wins if it lands first, and two workers
 * running concurrently cannot both auto-approve.
 */
export async function claimForAutoApproval(
  requestId: ObjectId,
  now: Date,
): Promise<ClientReviewRequestDocument | null> {
  const requests = await reviewRequestsCollection();
  return requests.findOneAndUpdate(
    { _id: requestId, status: "pending", dueAt: { $lte: now } },
    { $set: { status: "auto_approved", autoApprovedAt: now, completedAt: now, updatedAt: now } },
    { returnDocument: "after" },
  );
}

/** Releases a claim when the transition that followed it could not be applied. */
export async function releaseAutoApprovalClaim(requestId: ObjectId): Promise<void> {
  const requests = await reviewRequestsCollection();
  await requests.updateOne(
    { _id: requestId, status: "auto_approved" },
    {
      $set: {
        status: "pending",
        autoApprovedAt: null,
        completedAt: null,
        updatedAt: new Date(),
      },
    },
  );
}

export async function cancelRequest(
  requestId: ObjectId,
  cancelledBy: string,
  reason: string,
): Promise<boolean> {
  const requests = await reviewRequestsCollection();
  const now = new Date();
  const result = await requests.updateOne(
    { _id: requestId, status: { $in: ["pending", "responded"] } },
    {
      $set: {
        status: "cancelled",
        cancelledBy,
        cancelledAt: now,
        cancellationReason: reason,
        updatedAt: now,
      },
    },
  );

  if (result.modifiedCount > 0) {
    logger.info({
      action: "review.request.cancel",
      resourceId: idToString(requestId),
      userId: cancelledBy,
    });
    return true;
  }
  return false;
}

/** Requests that are due and still awaiting a response, oldest deadline first. */
/**
 * Versions whose internal review ran out of time.
 *
 * Read from the version rather than from a request row: internal review has no
 * request of its own, only the moment it was submitted. The claim that stops
 * two workers approving the same one is the conditional update in
 * `applyStatusChange`, which matches on status and revision.
 */
export async function findDueInternalReviews(
  now: Date,
  limit = 50,
): Promise<AssetVersionDocument[]> {
  const assets = await assetsCollection();
  // Two paces means no single cutoff separates the due from the rest, so the
  // query casts as wide as the shortest of them and each candidate is then
  // measured against its own deadline. Oldest first, so a long queue drains in
  // the order things were submitted rather than at random.
  const cutoff = new Date(now.getTime() - SHORTEST_INTERNAL_REVIEW_HOURS * 60 * 60 * 1000);

  const candidates = (await assets
    .find({
      workflowStatus: "pending_internal_review",
      internalSubmittedAt: { $lte: cutoff },
      status: { $ne: "deleted" },
    })
    .sort({ internalSubmittedAt: 1 })
    .limit(limit * 4)
    .toArray()) as AssetVersionDocument[];

  return candidates
    .filter((version) => {
      const dueAt = internalDueAtOf(version);
      return dueAt != null && dueAt.getTime() <= now.getTime();
    })
    .slice(0, limit);
}

export async function findDueRequests(
  now: Date,
  limit = 50,
): Promise<ClientReviewRequestDocument[]> {
  const requests = await reviewRequestsCollection();
  return requests
    .find({ status: "pending", dueAt: { $lte: now } })
    .sort({ dueAt: 1 })
    .limit(limit)
    .toArray();
}

/** Requests whose reminder window has opened but which are not yet due. */
export async function findRequestsNeedingReminder(
  now: Date,
  limit = 50,
): Promise<ClientReviewRequestDocument[]> {
  const requests = await reviewRequestsCollection();
  const candidates = await requests
    .find({ status: "pending", dueAt: { $gt: now } })
    .sort({ dueAt: 1 })
    .limit(limit * 4)
    .toArray();

  return candidates
    .filter((request) => computeReminderAt(request.submittedAt, request.requestType) <= now)
    .slice(0, limit);
}

/**
 * Finds requests left inconsistent with their version, for reconciliation.
 *
 * A request can only be `pending` while its version is in client review; any
 * other combination means something failed part-way and needs closing rather
 * than approving.
 */
export async function findInconsistentRequests(
  limit = 50,
): Promise<Array<{ request: ClientReviewRequestDocument; versionStatus: string | null }>> {
  const requests = await reviewRequestsCollection();
  const assets = await assetsCollection();

  const pending = await requests.find({ status: "pending" }).limit(limit).toArray();
  const results: Array<{ request: ClientReviewRequestDocument; versionStatus: string | null }> = [];

  for (const request of pending) {
    const asset = await assets.findOne(
      { _id: request.assetId },
      { projection: { workflowStatus: 1 } },
    );
    const status = (asset as { workflowStatus?: string } | null)?.workflowStatus ?? null;
    if (status !== "pending_client_review") {
      results.push({ request, versionStatus: status });
    }
  }

  return results;
}

/** Closes a request whose version has moved on without it. */
export async function cancelStaleRequest(requestId: ObjectId, reason: string): Promise<void> {
  const requests = await reviewRequestsCollection();
  const now = new Date();
  await requests.updateOne(
    { _id: requestId, status: "pending" },
    {
      $set: {
        status: "cancelled",
        cancelledBy: null,
        cancelledAt: now,
        cancellationReason: reason,
        updatedAt: now,
      },
    },
  );
}

export interface ClientReviewRequestDto {
  id: string;
  requestNumber: number;
  requestType: ClientReviewRequestType;
  timeoutHours: number;
  status: ClientReviewRequestDocument["status"];
  submittedAt: string;
  dueAt: string;
  firstClientResponseAt: string | null;
  autoApprovedAt: string | null;
  /** Server-computed, so a skewed client clock cannot change the outcome. */
  isOverdue: boolean;
  msRemaining: number;
}

export function serializeReviewRequest(
  request: ClientReviewRequestDocument,
  now = new Date(),
): ClientReviewRequestDto {
  return {
    id: idToString(request._id),
    requestNumber: request.requestNumber,
    requestType: request.requestType,
    timeoutHours: request.timeoutHours,
    status: request.status,
    submittedAt: request.submittedAt.toISOString(),
    dueAt: request.dueAt.toISOString(),
    firstClientResponseAt: request.firstClientResponseAt?.toISOString() ?? null,
    autoApprovedAt: request.autoApprovedAt?.toISOString() ?? null,
    isOverdue: request.status === "pending" && request.dueAt.getTime() <= now.getTime(),
    msRemaining: Math.max(0, request.dueAt.getTime() - now.getTime()),
  };
}

export function assertRequestBelongsTo(
  request: ClientReviewRequestDocument,
  assetId: ObjectId,
): void {
  if (!request.assetId.equals(assetId)) {
    throw conflict(ERROR_CODES.CONFLICT, "That review request belongs to a different version");
  }
}
