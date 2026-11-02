import "server-only";
import { ObjectId, type Filter } from "mongodb";
import { logger } from "@/lib/logger";
import {
  activityLogsCollection,
  projectsCollection,
  type ActivityActor,
  type ActivityEntityType,
  type ActivityLogDocument,
} from "@/server/db/collections";
import { allOf, cursorFilter, decodeCursor, encodeCursor, sortSpec } from "@/server/db/cursor";
import { idToString } from "@/server/db/serialize";
import { resolveUserNames } from "@/server/db/users";

/**
 * Append-only product history: who did what, to which version, and when.
 *
 * Two rules shape this module. Events carry a `dedupeKey` so a retried action
 * cannot write the same history twice, and a failed write is logged rather than
 * thrown — losing an audit line is bad, but losing an approval because the
 * audit write failed is worse.
 *
 * Never pass comment bodies, tokens, emails or filesystem paths in `metadata`.
 */

export type ActivityAction =
  // Administration of the installation. These carry no project, because they
  // do not happen inside one — which is also why only an administrator reads
  // them: the ordinary feed is scoped to projects and skips them entirely.
  | "user.created"
  | "user.role_changed"
  // Marked as a client's account, or no longer (D160).
  | "user.client_changed"
  | "user.password_reset"
  | "user.deleted"
  | "user.restored"
  | "project.created"
  | "project.updated"
  | "project.archived"
  | "project.restored"
  // A project can be removed outright, and that had no name here at all — so
  // the most destructive act in the application left no line behind it.
  | "project.deleted"
  | "member.invited"
  | "member.joined"
  | "member.removed"
  | "member.suspended"
  | "member.roles_changed"
  | "video.created"
  | "video.renamed"
  | "video.archived"
  | "video.restored"
  | "video.tags_changed"
  | "version.uploaded"
  | "version.deleted"
  | "version.processing_failed"
  | "version.submitted_internal"
  | "review.internal_changes_requested"
  | "review.sent_to_client"
  | "review.client_first_response"
  | "review.client_changes_requested"
  | "review.client_approved"
  | "review.auto_approved"
  | "review.request_cancelled"
  | "review.admin_override"
  | "review.reopened"
  | "folder.created"
  | "folder.renamed"
  | "folder.moved"
  | "folder.deleted"
  | "video.moved"
  | "tag.created"
  | "tag.updated"
  | "tag.archived"
  | "comment.created"
  | "comment.updated"
  | "comment.deleted"
  | "comment.resolved"
  | "share.created"
  | "share.revoked"
  | "worker.paused"
  | "worker.resumed";

export interface RecordActivityInput {
  projectId?: ObjectId | null;
  videoId?: ObjectId | null;
  assetId?: ObjectId | null;
  actor: ActivityActor;
  action: ActivityAction;
  entityType: ActivityEntityType;
  entityId: string;
  /** Server-composed sentence. Never interpolate user HTML. */
  summary: string;
  metadata?: Record<string, string | number | boolean | null>;
  /** Stable key for events that must survive a retry exactly once. */
  dedupeKey?: string | null;
  /** Whether a client reviewer may see this event. Defaults to internal-only. */
  clientVisible?: boolean;
}

/**
 * Writes one activity row.
 *
 * Returns false when the event already existed (a retry) or the write failed.
 * Callers treat this as advisory: the workflow transition has already happened.
 */
export async function recordActivity(input: RecordActivityInput): Promise<boolean> {
  try {
    const activity = await activityLogsCollection();
    const document: ActivityLogDocument = {
      _id: new ObjectId(),
      projectId: input.projectId ?? null,
      videoId: input.videoId ?? null,
      assetId: input.assetId ?? null,
      actor: input.actor,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      summary: input.summary,
      metadata: input.metadata ?? {},
      dedupeKey: input.dedupeKey ?? null,
      clientVisible: input.clientVisible ?? false,
      createdAt: new Date(),
    };

    await activity.insertOne(document);
    return true;
  } catch (error) {
    // A duplicate dedupeKey means the event is already recorded: expected on
    // retry, not a failure.
    if (isDuplicateKeyError(error)) return false;

    logger.error({
      action: "activity.write_failed",
      resourceId: input.entityId,
      resultCode: input.action,
    });
    return false;
  }
}

export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === 11000
  );
}

/**
 * Project names for a page of the feed.
 *
 * One query for the whole page rather than one per line, and only the names —
 * a feed is a list of sentences, and a project row would be the largest thing
 * fetched to render the smallest part of one.
 */
async function resolveProjectNames(ids: ObjectId[]): Promise<Map<string, string>> {
  const unique = [...new Map(ids.map((id) => [id.toHexString(), id])).values()];
  if (unique.length === 0) return new Map();

  const projects = await projectsCollection();
  const documents = await projects
    .find({ _id: { $in: unique } }, { projection: { name: 1 } })
    .toArray();

  return new Map(documents.map((project) => [idToString(project._id), project.name]));
}

export interface ActivityDto {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  actorName: string;
  actorType: "user" | "guest" | "system";
  projectId: string | null;
  /** The project it happened in, named. Null for what belongs to no project. */
  projectName: string | null;
  videoId: string | null;
  assetId: string | null;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface ListActivityInput {
  projectId?: ObjectId;
  videoId?: ObjectId;
  /** Restricts the feed to projects the viewer can open. */
  visibleProjectIds?: ObjectId[] | "all";
  /** Client-only viewers see just the events marked client visible. */
  clientOnlyProjectIds?: Set<string>;
  limit?: number;
  cursor?: string;
}

const ACTIVITY_PAGE_SIZE = 30;

export async function listActivity(
  input: ListActivityInput,
): Promise<{ items: ActivityDto[]; nextCursor: string | null }> {
  const activity = await activityLogsCollection();
  const limit = Math.min(input.limit ?? ACTIVITY_PAGE_SIZE, 100);
  const cursor = decodeCursor(input.cursor);
  const sortField = { field: "createdAt", direction: -1 } as const;

  const filter: Filter<ActivityLogDocument> = {};

  if (input.projectId) filter.projectId = input.projectId;
  if (input.videoId) filter.videoId = input.videoId;

  // Scope to what the viewer may open, before anything is read.
  if (input.visibleProjectIds && input.visibleProjectIds !== "all") {
    if (input.visibleProjectIds.length === 0) return { items: [], nextCursor: null };
    filter.projectId = input.projectId
      ? input.projectId
      : ({ $in: input.visibleProjectIds } as never);
  }

  // In a client-only project, only client-visible events are readable.
  let visible: Filter<ActivityLogDocument> | null = null;
  const clientOnly = input.clientOnlyProjectIds;
  if (clientOnly && clientOnly.size > 0) {
    const clientIds = [...clientOnly].map((id) => ObjectId.createFromHexString(id));
    visible = {
      $or: [
        { projectId: { $nin: clientIds } },
        { projectId: { $in: clientIds }, clientVisible: true },
      ],
    };
  }

  // Combined rather than assigned one after the other: both of these are `$or`s
  // and the second would replace the first. The one that lost was the cursor.
  Object.assign(
    filter,
    allOf<ActivityLogDocument>(cursorFilter<ActivityLogDocument>(cursor, sortField), visible),
  );

  const documents = await activity
    .find(filter)
    .sort(sortSpec(sortField))
    .limit(limit + 1)
    .toArray();

  const hasMore = documents.length > limit;
  const page = hasMore ? documents.slice(0, limit) : documents;
  const last = page[page.length - 1];

  const names = await resolveUserNames(
    page
      .filter((entry) => entry.actor.type === "user")
      .map((entry) => (entry.actor as { userId: string }).userId),
  );

  // Which project a line happened in, for the readers that span more than one.
  // The audit log is every project at once, where "Uploaded v2 of IMG_7402"
  // names the asset and leaves out the only other thing worth knowing.
  const projectNames = await resolveProjectNames(
    page.flatMap((entry) => (entry.projectId ? [entry.projectId] : [])),
  );

  return {
    items: page.map((entry) => ({
      id: idToString(entry._id),
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      summary: entry.summary,
      actorType: entry.actor.type,
      actorName:
        entry.actor.type === "user"
          ? (names.get(entry.actor.userId) ?? "Unknown user")
          : entry.actor.type === "guest"
            ? entry.actor.name
            : "System",
      projectId: entry.projectId ? idToString(entry.projectId) : null,
      projectName: entry.projectId ? (projectNames.get(idToString(entry.projectId)) ?? null) : null,
      videoId: entry.videoId ? idToString(entry.videoId) : null,
      assetId: entry.assetId ? idToString(entry.assetId) : null,
      metadata: entry.metadata,
      createdAt: entry.createdAt.toISOString(),
    })),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
  };
}
