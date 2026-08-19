import { updateCommentSchema } from "@/schemas/comment";
import { requireAssetAccess, toObjectId } from "@/server/permissions/access";
import {
  deleteComment,
  getCommentWithAsset,
  updateComment,
} from "@/server/comments/comment-service";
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

    return jsonOk(
      await updateComment(
        {
          commentId: toObjectId(commentId, "comment id"),
          userId: access.user.id,
          canModerate: viewer.canModerate,
          canComment: viewer.canComment,
        },
        changes,
      ),
    );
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
    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "comment.delete" });
  }
}
