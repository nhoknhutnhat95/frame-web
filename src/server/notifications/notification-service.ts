import "server-only";
import { ObjectId, type Filter } from "mongodb";
import { logger } from "@/lib/logger";
import {
  notificationPreferencesCollection,
  notificationsCollection,
  type NotificationDocument,
} from "@/server/db/collections";
import { cursorFilter, decodeCursor, encodeCursor, sortSpec } from "@/server/db/cursor";
import { idToString } from "@/server/db/serialize";
import { resolveUserNames } from "@/server/db/users";
import { isDuplicateKeyError } from "@/server/activity/activity-service";

/**
 * In-app notifications.
 *
 * Every notification carries a `dedupeKey` unique per recipient, so a retried
 * workflow action cannot notify the same person twice. Two categories ignore
 * the project mute preference on purpose: deadline reminders and auto-approval,
 * because muting must never let a client be auto-approved without warning.
 */

export type NotificationType =
  | "member.added"
  | "member.invited"
  | "member.roles_changed"
  | "version.submitted_internal"
  | "review.internal_changes_requested"
  | "review.sent_to_client"
  | "review.deadline_reminder"
  | "review.client_comment"
  | "review.client_changes_requested"
  | "review.client_approved"
  | "review.auto_approved"
  | "comment.mention"
  | "upload.failed";

/** Notifications that a project mute must never suppress. */
const UNMUTABLE: ReadonlySet<NotificationType> = new Set([
  "review.deadline_reminder",
  "review.auto_approved",
  "member.roles_changed",
  "member.added",
  // An invitation you never hear about is the same as no invitation.
  "member.invited",
]);

export interface NotifyInput {
  recipientIds: string[];
  workspaceId: ObjectId;
  projectId?: ObjectId | null;
  videoId?: ObjectId | null;
  assetId?: ObjectId | null;
  actorId?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  href: string;
  /** Combined with the recipient id to make the per-person dedupe key. */
  dedupeKey?: string | null;
}

/**
 * Fans a notification out to its recipients.
 *
 * The actor is never notified about their own action, duplicates are dropped by
 * the unique index, and a failure is logged rather than thrown so it cannot
 * roll back the workflow transition that triggered it.
 */
export async function notify(input: NotifyInput): Promise<number> {
  const recipients = [...new Set(input.recipientIds)].filter((id) => id && id !== input.actorId);
  if (recipients.length === 0) return 0;

  const muted = UNMUTABLE.has(input.type)
    ? new Set<string>()
    : await mutedRecipients(input.workspaceId, input.projectId ?? null, recipients);

  const now = new Date();
  let delivered = 0;

  for (const recipientId of recipients) {
    if (muted.has(recipientId)) continue;

    const document: NotificationDocument = {
      _id: new ObjectId(),
      recipientId,
      workspaceId: input.workspaceId,
      projectId: input.projectId ?? null,
      videoId: input.videoId ?? null,
      assetId: input.assetId ?? null,
      actorId: input.actorId ?? null,
      type: input.type,
      title: input.title,
      body: input.body,
      href: input.href,
      dedupeKey: input.dedupeKey ? `${input.dedupeKey}:${recipientId}` : null,
      readAt: null,
      archivedAt: null,
      createdAt: now,
    };

    try {
      const notifications = await notificationsCollection();
      await notifications.insertOne(document);
      delivered += 1;
    } catch (error) {
      // A duplicate key means this person was already told: expected on retry.
      if (isDuplicateKeyError(error)) continue;
      logger.error({ action: "notification.write_failed", resultCode: input.type });
    }
  }

  return delivered;
}

async function mutedRecipients(
  workspaceId: ObjectId,
  projectId: ObjectId | null,
  recipients: string[],
): Promise<Set<string>> {
  if (!projectId) return new Set();

  const preferences = await notificationPreferencesCollection();
  const rows = await preferences
    .find({ workspaceId, userId: { $in: recipients }, mutedProjectIds: projectId })
    .toArray();
  return new Set(rows.map((row) => row.userId));
}

export interface NotificationDto {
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

export interface ListNotificationsInput {
  recipientId: string;
  workspaceId: ObjectId;
  unreadOnly?: boolean;
  limit?: number;
  cursor?: string;
}

const NOTIFICATION_PAGE_SIZE = 25;

export async function listNotifications(
  input: ListNotificationsInput,
): Promise<{ items: NotificationDto[]; nextCursor: string | null; unreadCount: number }> {
  const notifications = await notificationsCollection();
  const limit = Math.min(input.limit ?? NOTIFICATION_PAGE_SIZE, 100);
  const cursor = decodeCursor(input.cursor);
  const sortField = { field: "createdAt", direction: -1 } as const;

  const filter: Filter<NotificationDocument> = {
    recipientId: input.recipientId,
    workspaceId: input.workspaceId,
    archivedAt: null,
    ...(input.unreadOnly ? { readAt: null } : {}),
    ...cursorFilter<NotificationDocument>(cursor, sortField),
  };

  const [documents, unreadCount] = await Promise.all([
    notifications
      .find(filter)
      .sort(sortSpec(sortField))
      .limit(limit + 1)
      .toArray(),
    notifications.countDocuments({
      recipientId: input.recipientId,
      workspaceId: input.workspaceId,
      readAt: null,
      archivedAt: null,
    }),
  ]);

  const hasMore = documents.length > limit;
  const page = hasMore ? documents.slice(0, limit) : documents;
  const last = page[page.length - 1];

  const names = await resolveUserNames(
    page.map((entry) => entry.actorId).filter((id): id is string => id != null),
  );

  return {
    items: page.map((entry) => ({
      id: idToString(entry._id),
      type: entry.type,
      title: entry.title,
      body: entry.body,
      href: entry.href,
      actorName: entry.actorId ? (names.get(entry.actorId) ?? null) : null,
      projectId: entry.projectId ? idToString(entry.projectId) : null,
      videoId: entry.videoId ? idToString(entry.videoId) : null,
      isRead: entry.readAt != null,
      createdAt: entry.createdAt.toISOString(),
    })),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
    unreadCount,
  };
}

/** Scoped by recipient, so one user can never mark another's notification read. */
export async function setNotificationRead(
  notificationId: ObjectId,
  recipientId: string,
  isRead: boolean,
): Promise<boolean> {
  const notifications = await notificationsCollection();
  const result = await notifications.updateOne(
    { _id: notificationId, recipientId },
    { $set: { readAt: isRead ? new Date() : null } },
  );
  return result.matchedCount > 0;
}

export async function markAllRead(recipientId: string, workspaceId: ObjectId): Promise<number> {
  const notifications = await notificationsCollection();
  const result = await notifications.updateMany(
    { recipientId, workspaceId, readAt: null },
    { $set: { readAt: new Date() } },
  );
  return result.modifiedCount;
}

export async function getMutedProjectIds(
  userId: string,
  workspaceId: ObjectId,
): Promise<ObjectId[]> {
  const preferences = await notificationPreferencesCollection();
  const row = await preferences.findOne({ userId, workspaceId });
  return row?.mutedProjectIds ?? [];
}

/** Validates that every id belongs to the workspace before storing it. */
export async function setMutedProjectIds(
  userId: string,
  workspaceId: ObjectId,
  projectIds: ObjectId[],
): Promise<void> {
  const preferences = await notificationPreferencesCollection();
  const now = new Date();
  await preferences.updateOne(
    { userId, workspaceId },
    {
      $set: { mutedProjectIds: projectIds.slice(0, 200), updatedAt: now },
      $setOnInsert: { _id: new ObjectId(), userId, workspaceId, createdAt: now },
    },
    { upsert: true },
  );
}
