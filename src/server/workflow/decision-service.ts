import "server-only";
import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { logger } from "@/lib/logger";
import {
  reviewDecisionsCollection,
  type AssetVersionDocument,
  type ReviewDecisionDocument,
  type ReviewDecisionType,
  type ReviewStage,
  type VideoDocument,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { resolveUserNames } from "@/server/db/users";
import { isDuplicateKeyError } from "@/server/activity/activity-service";

/**
 * Immutable review decisions.
 *
 * A decision is never updated or deleted. Reversing one means writing a new
 * record that references it, so the history of who decided what, and when,
 * always survives.
 *
 * The idempotency key is derived from the facts of the decision rather than
 * generated, so a retried request produces the same key and the unique index
 * turns the second write into a no-op.
 */

export interface RecordDecisionInput {
  video: VideoDocument;
  version: AssetVersionDocument;
  stage: ReviewStage;
  decision: ReviewDecisionType;
  note: string | null;
  decisionSource: "user" | "system";
  decidedBy: string | null;
  /** Distinguishes repeated decisions on the same version, e.g. a reissue. */
  attemptKey: string;
  /** Original deadline, recorded on auto-approval to measure worker lag. */
  scheduledDueAt?: Date | null;
}

export function buildIdempotencyKey(
  assetId: ObjectId,
  stage: ReviewStage,
  decision: ReviewDecisionType,
  attemptKey: string,
): string {
  const raw = `${assetId.toHexString()}:${stage}:${decision}:${attemptKey}`;
  return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

export interface RecordDecisionResult {
  decision: ReviewDecisionDocument;
  /** False when an identical decision already existed, i.e. this was a retry. */
  created: boolean;
}

export async function recordDecision(
  input: RecordDecisionInput,
): Promise<RecordDecisionResult> {
  const decisions = await reviewDecisionsCollection();
  const idempotencyKey = buildIdempotencyKey(
    input.version._id,
    input.stage,
    input.decision,
    input.attemptKey,
  );

  const document: ReviewDecisionDocument = {
    _id: new ObjectId(),
    workspaceId: input.video.workspaceId,
    projectId: input.video.projectId,
    videoId: input.video._id,
    assetId: input.version._id,
    versionNumber: input.version.versionNumber,
    stage: input.stage,
    decision: input.decision,
    note: input.note,
    decisionSource: input.decisionSource,
    // Never invent a user for a system decision.
    decidedBy: input.decisionSource === "system" ? null : input.decidedBy,
    idempotencyKey,
    scheduledDueAt: input.scheduledDueAt ?? null,
    // Real time, not the deadline: backdating would hide worker lag.
    createdAt: new Date(),
  };

  try {
    await decisions.insertOne(document);
    logger.info({
      action: "review.decision",
      resourceId: idToString(input.version._id),
      userId: input.decidedBy ?? undefined,
      stage: input.stage,
      decision: input.decision,
      source: input.decisionSource,
    });
    return { decision: document, created: true };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const existing = await decisions.findOne({ idempotencyKey });
      if (existing) return { decision: existing, created: false };
    }
    throw error;
  }
}

/**
 * Decisions on a version.
 *
 * A client-only viewer sees the client stage only: an internal decision carries
 * the internal reviewer name and note, which is internal detail they are not
 * entitled to. Filtered in the query rather than after.
 */
export async function listDecisions(
  assetId: ObjectId,
  options: { stages?: ReviewStage[] } = {},
): Promise<ReviewDecisionDocument[]> {
  const decisions = await reviewDecisionsCollection();
  return decisions
    .find({ assetId, ...(options.stages ? { stage: { $in: options.stages } } : {}) })
    .sort({ createdAt: 1 })
    .limit(200)
    .toArray();
}

/** True when this version already carries a valid internal approval. */
export async function hasInternalApproval(assetId: ObjectId): Promise<boolean> {
  const decisions = await reviewDecisionsCollection();
  const count = await decisions.countDocuments({
    assetId,
    stage: "internal",
    decision: { $in: ["approved", "admin_override"] },
  });
  return count > 0;
}

export interface ReviewDecisionDto {
  id: string;
  stage: ReviewStage;
  decision: ReviewDecisionType;
  note: string | null;
  decidedByName: string | null;
  decisionSource: "user" | "system";
  versionNumber: number;
  createdAt: string;
  /** Delay between the deadline and the worker actually running, in ms. */
  autoApprovalDelayMs: number | null;
}

export async function serializeDecisions(
  documents: ReviewDecisionDocument[],
): Promise<ReviewDecisionDto[]> {
  const names = await resolveUserNames(
    documents.map((entry) => entry.decidedBy).filter((id): id is string => id != null),
  );

  return documents.map((entry) => ({
    id: idToString(entry._id),
    stage: entry.stage,
    decision: entry.decision,
    note: entry.note,
    // A system decision is labelled as such, never attributed to a person.
    decidedByName:
      entry.decisionSource === "system"
        ? null
        : entry.decidedBy
          ? (names.get(entry.decidedBy) ?? "Unknown user")
          : null,
    decisionSource: entry.decisionSource,
    versionNumber: entry.versionNumber,
    createdAt: entry.createdAt.toISOString(),
    autoApprovalDelayMs:
      entry.scheduledDueAt != null
        ? entry.createdAt.getTime() - entry.scheduledDueAt.getTime()
        : null,
  }));
}
