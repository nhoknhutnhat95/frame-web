import "server-only";
import type { ObjectId } from "mongodb";
import { logger } from "@/lib/logger";
import {
  assetsCollection,
  commentsCollection,
  videosCollection,
  type AssetVersionDocument,
  type VideoDocument,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { displayNameFor } from "@/server/db/users";
import { notify, type NotificationType } from "@/server/notifications/notification-service";
import { projectRolesOf } from "@/server/permissions/permission-service";
import { isClientOnly } from "@/server/permissions/role-definitions";
import { clientReviewersToNotify, reviewersToNotify } from "@/server/workflow/stage-recipients";
import { hasReachedClient } from "@/server/workflow/transition-policy";
import type { CommentAudience } from "@/schemas/comment";

/**
 * Telling the people a comment concerns that it was written (D149).
 *
 * A comment used to reach nobody unless it was a client's first answer in a
 * round, or one added to a version the team was revising. Now every comment on
 * a version goes to whoever it concerns:
 *
 * - whoever uploaded the version, and whoever made the card;
 * - everyone already in that version's conversation;
 * - whoever the version is waiting on — its internal reviewers while it is in
 *   internal review, its client reviewers while it is with the client;
 * - on a client's first answer in a round, the internal reviewers, as before;
 * - on a version being revised, whoever is making the newer one.
 *
 * Nobody hears of a comment they could not read: an internal note never
 * reaches a client, and a client hears nothing of a version they were never
 * handed. The author is never told of their own comment, a project mute holds,
 * and one comment tells one person once.
 */

/** How much of a comment a notification quotes. */
const QUOTE_LENGTH = 100;

export interface AnnouncedComment {
  id: string;
  body: string;
  audience: CommentAudience;
  /** A member who wrote it, or a guest on a share link by the name they gave. */
  author: { userId: string; isClient: boolean } | { guestName: string };
  /** A client's first answer in a round, which also stopped the clock. */
  isFirstClientResponse?: boolean;
}

export async function announceComment(
  assetId: ObjectId,
  comment: AnnouncedComment,
): Promise<number> {
  try {
    const assets = await assetsCollection();
    const version = (await assets.findOne({ _id: assetId })) as AssetVersionDocument | null;
    // A file that is no version of anything has no conversation around it.
    if (!version?.videoId) return 0;
    const videos = await videosCollection();
    const video = await videos.findOne({ _id: version.videoId });
    if (!video) return 0;

    // Being revised, as the client sees it (D148): this version was replaced
    // or reopened, and nothing newer has reached them yet.
    const newest =
      video.currentAssetId && !video.currentAssetId.equals(version._id)
        ? ((await assets.findOne({ _id: video.currentAssetId })) as AssetVersionDocument | null)
        : null;
    const isBeingRevised =
      (version.workflowStatus === "superseded" || version.workflowStatus === "draft") &&
      (newest == null || !hasReachedClient(newest));

    const scene: Scene = { version, video, newest, isBeingRevised };
    const candidates = await concernedWith(scene, comment);
    const recipients = await whoMayRead(scene, comment.audience, candidates);
    const { type, title, body } = await wordingFor(scene, comment);

    return await notify({
      recipientIds: recipients,
      projectId: video.projectId,
      videoId: video._id,
      assetId,
      actorId: "userId" in comment.author ? comment.author.userId : null,
      type,
      title,
      body,
      href: `/videos/${idToString(video._id)}?version=${idToString(assetId)}`,
      dedupeKey: `comment:${comment.id}`,
    });
  } catch (error) {
    // The comment stands either way; a lost notification is logged, not thrown.
    logger.error({
      action: "comment.notify_failed",
      resourceId: idToString(assetId),
      resultCode: error instanceof Error ? error.name : "unknown",
    });
    return 0;
  }
}

/** The version commented on, and what it means to the people around it. */
interface Scene {
  version: AssetVersionDocument;
  video: VideoDocument;
  /** The card's newest version, when that is a different one. */
  newest: AssetVersionDocument | null;
  /** Replaced or reopened, with nothing newer in front of the client yet (D148). */
  isBeingRevised: boolean;
}

/** Everyone the comment concerns, before asking whether they may read it. */
async function concernedWith(
  { version, video, newest, isBeingRevised }: Scene,
  comment: AnnouncedComment,
): Promise<Set<string>> {
  const comments = await commentsCollection();
  const conversation = (await comments.distinct("author.userId", {
    assetId: version._id,
    "author.type": "user",
  })) as string[];

  const concerned = new Set<string>([version.uploadedBy, video.createdBy, ...conversation]);
  const add = (ids: readonly string[]) => ids.forEach((id) => concerned.add(id));

  // Whoever the version is waiting on, found as they were when told it was: a
  // card that names nobody leaves the stage to everyone holding the role.
  const internalReviewers = () =>
    reviewersToNotify(video.projectId, video.internalReviewerIds, "review.internalDecision");
  if (version.workflowStatus === "pending_internal_review") add(await internalReviewers());
  if (version.workflowStatus === "pending_client_review") {
    add(await clientReviewersToNotify(video.projectId, video.clientReviewerIds));
  }

  // A client's first answer in a round goes to the internal reviewers too, as
  // it always has: it is what stopped the clock.
  if (comment.isFirstClientResponse) add(await internalReviewers());

  // A note on a version the team is revising goes to whoever uploaded the
  // newer one too, which is where the work is now (D148).
  if (isBeingRevised && newest) concerned.add(newest.uploadedBy);

  return concerned;
}

/** Of those, whoever is still in the project and may read this comment. */
async function whoMayRead(
  { version, video }: Scene,
  audience: CommentAudience,
  candidates: Set<string>,
): Promise<string[]> {
  const reachedClient = hasReachedClient(version);
  const readers: string[] = [];
  for (const userId of candidates) {
    if (!userId) continue;
    const { roles } = await projectRolesOf(video.projectId, userId);
    // Left the project: nothing of it is theirs to hear about any more.
    if (roles.length === 0) continue;
    // A client reads neither the internal thread nor a version never handed to
    // them, and is told of neither.
    if (isClientOnly(roles) && (audience === "internal" || !reachedClient)) continue;
    readers.push(userId);
  }
  return readers;
}

/** The line in the bell and the toast: who, about what, and the words. */
async function wordingFor(
  { version, video, isBeingRevised }: Scene,
  comment: AnnouncedComment,
): Promise<{ type: NotificationType; title: string; body: string }> {
  const about = `v${version.versionNumber} của "${video.title}"`;
  const words = quote(comment.body);
  const quoted = words ? `: “${words}”` : "";

  if ("guestName" in comment.author) {
    return {
      type: "comment.created",
      title: "Góp ý qua link chia sẻ",
      body: `${comment.author.guestName} bình luận về ${about}${quoted}`,
    };
  }

  const name = await displayNameFor(comment.author.userId);
  if (!comment.author.isClient) {
    return {
      type: "comment.created",
      title: "Bình luận mới",
      body: `${name} bình luận về ${about}${quoted}`,
    };
  }

  if (comment.isFirstClientResponse) {
    return {
      type: "review.client_comment",
      title: "Khách đã góp ý",
      body: `${name} bình luận về ${about}${quoted}. Việc tự động duyệt tạm dừng cho tới khi họ quyết.`,
    };
  }
  if (isBeingRevised) {
    return {
      type: "review.client_comment",
      title: "Khách góp ý thêm",
      body: `${name} góp ý thêm vào ${about} trong lúc đội đang sửa${quoted}`,
    };
  }
  return {
    type: "review.client_comment",
    title: "Khách bình luận",
    body: `${name} bình luận về ${about}${quoted}`,
  };
}

/** The comment's words on one line, cut short where a notification has no room. */
function quote(body: string): string {
  const text = body.replace(/\s+/g, " ").trim();
  return text.length > QUOTE_LENGTH ? `${text.slice(0, QUOTE_LENGTH - 1)}…` : text;
}
