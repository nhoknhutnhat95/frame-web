import "server-only";
import { ObjectId, type Sort } from "mongodb";
import { ERROR_CODES, forbidden, notFound, validationFailed } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { resolveUserNames } from "@/server/db/users";
import {
  commentsCollection,
  type AssetDocument,
  type CommentAuthor,
  type CommentDocument,
  type WorkspaceRole,
} from "@/server/db/collections";
import { idToString, serializeComment, type CommentViewer } from "@/server/db/serialize";
import { roleCanActOn } from "@/server/permissions/roles";
import { normalizeAnnotationInput, type Annotation } from "@/schemas/annotation";
import type { CommentFilter, CommentSort, CommentVisibility } from "@/schemas/comment";
import type { CommentDto } from "@/types/dto";

/**
 * Comment reads and writes. Authorization for the asset happens before these
 * are called; the per-comment "own vs any" checks live here.
 */

const MAX_COMMENTS_PER_ASSET = 2000;

/** Comment timestamps must land inside the video, with a small tolerance. */
export function assertTimeWithinAsset(timeMs: number, asset: AssetDocument): void {
  if (asset.durationMs == null || asset.durationMs <= 0) return;
  // A comment captured on the last frame can round just past the duration.
  const tolerance = 250;
  if (timeMs > asset.durationMs + tolerance) {
    throw validationFailed("That timestamp is beyond the end of this video", [
      { path: "timeMs", message: `Must be between 0 and ${asset.durationMs} ms` },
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
}

export async function listComments(input: ListCommentsInput): Promise<CommentDto[]> {
  const comments = await commentsCollection();

  const filter: Record<string, unknown> = { assetId: input.assetId };
  if (input.status === "open") filter.status = "open";
  if (input.publicOnly) filter.visibility = "public";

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
  visibility: CommentVisibility;
  annotation: Annotation | null;
  viewer: CommentViewer;
}

export async function createComment(input: CreateCommentInput): Promise<CommentDto> {
  assertTimeWithinAsset(input.timeMs, input.asset);

  const comments = await commentsCollection();
  const now = new Date();

  const document: CommentDocument = {
    _id: new ObjectId(),
    workspaceId: input.asset.workspaceId,
    projectId: input.asset.projectId,
    assetId: input.asset._id,
    author: input.author,
    // Stored and rendered as plain text; nothing here is ever parsed as HTML.
    body: input.body,
    timeMs: Math.max(0, Math.round(input.timeMs)),
    visibility: input.visibility,
    status: "open",
    annotation: normalizeAnnotationInput(input.annotation),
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
  if (!comment) throw notFound(ERROR_CODES.COMMENT_NOT_FOUND, "Comment not found");
  return comment;
}

function isOwnComment(comment: CommentDocument, userId: string): boolean {
  return comment.author.type === "user" && comment.author.userId === userId;
}

export interface MutateCommentContext {
  commentId: ObjectId;
  userId: string;
  role: WorkspaceRole;
}

export async function updateComment(
  ctx: MutateCommentContext,
  changes: { body?: string; visibility?: CommentVisibility },
): Promise<CommentDto> {
  const comment = await loadComment(ctx.commentId);
  const own = isOwnComment(comment, ctx.userId);

  if (!roleCanActOn(ctx.role, "comment.updateOwn", "comment.updateAny", own)) {
    throw forbidden("You cannot edit this comment");
  }

  const nextBody = changes.body ?? comment.body;
  if (nextBody.length === 0 && comment.annotation == null) {
    throw validationFailed("A comment needs text or a drawing");
  }

  const comments = await commentsCollection();
  const now = new Date();
  const updated = await comments.findOneAndUpdate(
    { _id: ctx.commentId },
    {
      $set: {
        ...(changes.body !== undefined ? { body: changes.body } : {}),
        ...(changes.visibility !== undefined ? { visibility: changes.visibility } : {}),
        editedAt: now,
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.COMMENT_NOT_FOUND, "Comment not found");

  logger.info({ action: "comment.update", resourceId: idToString(ctx.commentId), userId: ctx.userId });

  const names = await resolveAuthorNames([updated]);
  return serializeComment(updated, { userId: ctx.userId, role: ctx.role }, names);
}

export async function deleteComment(ctx: MutateCommentContext): Promise<void> {
  const comment = await loadComment(ctx.commentId);
  const own = isOwnComment(comment, ctx.userId);

  if (!roleCanActOn(ctx.role, "comment.deleteOwn", "comment.deleteAny", own)) {
    throw forbidden("You cannot delete this comment");
  }

  const comments = await commentsCollection();
  await comments.deleteOne({ _id: ctx.commentId });

  logger.info({ action: "comment.delete", resourceId: idToString(ctx.commentId), userId: ctx.userId });
}

/** Toggles between open and resolved. */
export async function toggleResolveComment(ctx: MutateCommentContext): Promise<CommentDto> {
  const comment = await loadComment(ctx.commentId);
  const own = isOwnComment(comment, ctx.userId);

  if (!roleCanActOn(ctx.role, "comment.resolveOwn", "comment.resolveAny", own)) {
    throw forbidden("You cannot resolve this comment");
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
  if (!updated) throw notFound(ERROR_CODES.COMMENT_NOT_FOUND, "Comment not found");

  logger.info({
    action: "comment.resolve",
    resourceId: idToString(ctx.commentId),
    userId: ctx.userId,
    resultCode: nextStatus,
  });

  const names = await resolveAuthorNames([updated]);
  return serializeComment(updated, { userId: ctx.userId, role: ctx.role }, names);
}

/** Loads a comment along with the asset it belongs to, for permission checks. */
export async function getCommentWithAsset(commentId: string) {
  if (!ObjectId.isValid(commentId)) {
    throw notFound(ERROR_CODES.COMMENT_NOT_FOUND, "Comment not found");
  }
  const comment = await loadComment(new ObjectId(commentId));
  return { comment, assetId: comment.assetId };
}
