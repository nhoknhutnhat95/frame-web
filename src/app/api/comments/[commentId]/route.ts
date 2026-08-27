import { updateCommentSchema } from "@/schemas/comment";
import { requireAssetAccess, toObjectId } from "@/server/permissions/access";
import {
  deleteComment,
  getCommentWithAsset,
  updateComment,
} from "@/server/comments/comment-service";
import { recordActivity } from "@/server/activity/activity-service";
import { handleRouteError, jsonOk, noContent, readJsonBody } from "@/server/http/respond";
import { commentViewerFor } from "@/server/db/serialize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, ctx: RouteContext<"/api/comments/[commentId]">) {
  try {
    const { commentId } = await ctx.params;
    const changes = updateCommentSchema.parse(await readJsonBody(request));

    // Access is derived from the asset the comment belongs to, never from the
    // request body.
    const { assetId } = await getCommentWithAsset(commentId);
    const access = await requireAssetAccess(assetId, "video.view");
    const viewer = commentViewerFor(access);

    const updated = await updateComment(
      {
        commentId: toObjectId(commentId, "comment id"),
        userId: access.user.id,
        canModerate: viewer.canModerate,
        canComment: viewer.canComment,
      },
      changes,
    );

    // An edit leaves no trace in the thread — the words are simply different
    // now — so this line is the only record that they changed at all.
    await recordActivity({
      projectId: access.asset.projectId,
      assetId: access.asset._id,
      actor: { type: "user", userId: access.user.id },
      action: "comment.updated",
      entityType: "comment",
      entityId: commentId,
      summary: `Sửa một bình luận trên "${access.asset.displayName}"`,
    });

    return jsonOk(updated);
  } catch (error) {
    return handleRouteError(error, { action: "comment.update" });
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/comments/[commentId]">) {
  try {
    const { commentId } = await ctx.params;
    const { assetId } = await getCommentWithAsset(commentId);
    const access = await requireAssetAccess(assetId, "video.view");
    const viewer = commentViewerFor(access);

    await deleteComment({
      commentId: toObjectId(commentId, "comment id"),
      userId: access.user.id,
      canModerate: viewer.canModerate,
      canComment: viewer.canComment,
    });

    // The strongest reason any of this is logged: a removed comment is gone
    // from the thread, and without this line nothing anywhere says it existed.
    await recordActivity({
      projectId: access.asset.projectId,
      assetId: access.asset._id,
      actor: { type: "user", userId: access.user.id },
      action: "comment.deleted",
      entityType: "comment",
      entityId: commentId,
      summary: `Xoá một bình luận trên "${access.asset.displayName}"`,
    });

    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "comment.delete" });
  }
}
