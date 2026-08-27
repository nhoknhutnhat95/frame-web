import "server-only";
import { ObjectId, type Sort } from "mongodb";
import { ERROR_CODES, forbidden, notFound, validationFailed } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { resolveUserNames } from "@/server/db/users";
import {
  commentsCollection,
  type AssetDocument,
  type CommentAuthor,
  type CommentAudience,
  type CommentDocument,
  type CommentVisibility,
} from "@/server/db/collections";
import { idToString, serializeComment, type CommentViewer } from "@/server/db/serialize";
import { normalizeAnnotationInput, type Annotation } from "@/schemas/annotation";
import type { CommentFilter, CommentSort } from "@/schemas/comment";
import type { CommentDto } from "@/types/dto";

/**
 * Comment reads and writes. Authorization for the asset happens before these
 * are called; the per-comment "own vs any" checks live here.
 */

const MAX_COMMENTS_PER_ASSET = 2000;

/** Comment timestamps must land inside the video, with a small tolerance. */
/** Keeps the legacy visibility field consistent with the audience. */
export function visibilityForAudience(audience: CommentAudience): CommentVisibility {
  return audience === "public" ? "public" : "project";
}

export function assertTimeWithinAsset(timeMs: number, asset: AssetDocument): void {
  if (asset.durationMs == null || asset.durationMs <= 0) return;
  // A comment captured on the last frame can round just past the duration.
  const tolerance = 250;
  if (timeMs > asset.durationMs + tolerance) {
    throw validationFailed("Mốc thời gian đó vượt quá độ dài của nội dung này", [
      { path: "timeMs", message: `Phải nằm trong khoảng 0 tới ${asset.durationMs} ms` },
    ]);
  }
}

function resolveAuthorNames(comments: CommentDocument[]): Promise<Map<string, string>> {
  return resolveUserNames(
    comments
      .filter((comment) => comment.author.type === "user")
      .map((comment) => (comment.author as { userId: string }).userId),
  );
}

export interface ListCommentsInput {
  assetId: ObjectId;
  viewer: CommentViewer;
  sort?: CommentSort;
  status?: CommentFilter;
  /** Public review pages see only comments marked public. */
  publicOnly?: boolean;
  /** Restricts the feed to specific audiences; the server never trusts the client to filter. */
  audiences?: CommentAudience[];
}

export async function listComments(input: ListCommentsInput): Promise<CommentDto[]> {
  const comments = await commentsCollection();

  const filter: Record<string, unknown> = { assetId: input.assetId };
  if (input.status === "open") filter.status = "open";
  if (input.publicOnly) filter.audience = "public";
  else if (input.audiences) filter.audience = { $in: input.audiences };

  const sort: Sort =
    input.sort === "newest" ? { createdAt: -1, _id: -1 } : { timeMs: 1, createdAt: 1 };

  const documents = await comments.find(filter).sort(sort).limit(MAX_COMMENTS_PER_ASSET).toArray();
  const names = await resolveAuthorNames(documents);

  return documents.map((comment) => serializeComment(comment, input.viewer, names));
}

export interface CreateCommentInput {
  asset: AssetDocument;
  author: CommentAuthor;
  body: string;
  timeMs: number;
  audience: CommentAudience;
  annotation: Annotation | null;
  textAnchor?: CommentDocument["textAnchor"];
  viewer: CommentViewer;
}

export async function createComment(input: CreateCommentInput): Promise<CommentDto> {
  // A script has no length; its comments carry an anchor instead of a moment,
  // and the time bound is checked against a duration that does not exist.
  if (input.textAnchor == null) assertTimeWithinAsset(input.timeMs, input.asset);

  const comments = await commentsCollection();
  const now = new Date();

  const document: CommentDocument = {
    _id: new ObjectId(),
    projectId: input.asset.projectId,
    assetId: input.asset._id,
    author: input.author,
    // Stored and rendered as plain text; nothing here is ever parsed as HTML.
    body: input.body,
    timeMs: Math.max(0, Math.round(input.timeMs)),
    audience: input.audience,
    // Kept in step for any reader still on the MVP field.
    visibility: visibilityForAudience(input.audience),
    status: "open",
    annotation: normalizeAnnotationInput(input.annotation),
    textAnchor: input.textAnchor ?? null,
    createdAt: now,
    updatedAt: now,
    editedAt: null,
    resolvedAt: null,
    resolvedBy: null,
  };

  await comments.insertOne(document);

  logger.info({
    action: "comment.create",
    resourceId: idToString(document._id),
    userId: input.author.type === "user" ? input.author.userId : undefined,
    assetId: idToString(input.asset._id),
    hasAnnotation: document.annotation != null,
  });

  const names = await resolveAuthorNames([document]);
  return serializeComment(document, input.viewer, names);
}

async function loadComment(commentId: ObjectId): Promise<CommentDocument> {
  const comments = await commentsCollection();
  const comment = await comments.findOne({ _id: commentId });
  if (!comment) throw notFound(ERROR_CODES.COMMENT_NOT_FOUND, "Không tìm thấy bình luận");
  return comment;
}

function isOwnComment(comment: CommentDocument, userId: string): boolean {
  return comment.author.type === "user" && comment.author.userId === userId;
}

export interface MutateCommentContext {
  commentId: ObjectId;
  userId: string;
  /** May act on any comment in the project. */
  canModerate: boolean;
  /** May write comments at all, and so may act on their own. */
  canComment: boolean;
}

export async function updateComment(
  ctx: MutateCommentContext,
  changes: { body?: string; audience?: CommentAudience },
): Promise<CommentDto> {
  const comment = await loadComment(ctx.commentId);
  const own = isOwnComment(comment, ctx.userId);

  if (!ctx.canModerate && !(own && ctx.canComment)) {
    throw forbidden("Bạn không sửa được bình luận này");
  }

  const nextBody = changes.body ?? comment.body;
  if (nextBody.length === 0 && comment.annotation == null) {
    throw validationFailed("Bình luận cần có chữ hoặc nét vẽ");
  }

  const comments = await commentsCollection();
  const now = new Date();
  const updated = await comments.findOneAndUpdate(
    { _id: ctx.commentId },
    {
      $set: {
        ...(changes.body !== undefined ? { body: changes.body } : {}),
        ...(changes.audience !== undefined
          ? { audience: changes.audience, visibility: visibilityForAudience(changes.audience) }
          : {}),
        editedAt: now,
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.COMMENT_NOT_FOUND, "Không tìm thấy bình luận");

  logger.info({
    action: "comment.update",
    resourceId: idToString(ctx.commentId),
    userId: ctx.userId,
  });

  const names = await resolveAuthorNames([updated]);
  return serializeComment(
    updated,
    { userId: ctx.userId, canModerate: ctx.canModerate, canComment: ctx.canComment },
    names,
  );
}

export async function deleteComment(ctx: MutateCommentContext): Promise<void> {
  const comment = await loadComment(ctx.commentId);
  const own = isOwnComment(comment, ctx.userId);

  if (!ctx.canModerate && !(own && ctx.canComment)) {
    throw forbidden("Bạn không xoá được bình luận này");
  }

  const comments = await commentsCollection();
  await comments.deleteOne({ _id: ctx.commentId });

  logger.info({
    action: "comment.delete",
    resourceId: idToString(ctx.commentId),
    userId: ctx.userId,
  });
}

/** Toggles between open and resolved. */
export async function toggleResolveComment(ctx: MutateCommentContext): Promise<CommentDto> {
  const comment = await loadComment(ctx.commentId);
  const own = isOwnComment(comment, ctx.userId);

  if (!ctx.canModerate && !(own && ctx.canComment)) {
    throw forbidden("Bạn không đánh dấu xử lý được bình luận này");
  }

  const nextStatus = comment.status === "resolved" ? "open" : "resolved";
  const now = new Date();

  const comments = await commentsCollection();
  const updated = await comments.findOneAndUpdate(
    { _id: ctx.commentId },
    {
      $set: {
        status: nextStatus,
        resolvedAt: nextStatus === "resolved" ? now : null,
        resolvedBy: nextStatus === "resolved" ? ctx.userId : null,
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.COMMENT_NOT_FOUND, "Không tìm thấy bình luận");

  logger.info({
    action: "comment.resolve",
    resourceId: idToString(ctx.commentId),
    userId: ctx.userId,
    resultCode: nextStatus,
  });

  const names = await resolveAuthorNames([updated]);
  return serializeComment(
    updated,
    { userId: ctx.userId, canModerate: ctx.canModerate, canComment: ctx.canComment },
    names,
  );
}

/** Loads a comment along with the asset it belongs to, for permission checks. */
export async function getCommentWithAsset(commentId: string) {
  if (!ObjectId.isValid(commentId)) {
    throw notFound(ERROR_CODES.COMMENT_NOT_FOUND, "Không tìm thấy bình luận");
  }
  const comment = await loadComment(new ObjectId(commentId));
  return { comment, assetId: comment.assetId };
}
