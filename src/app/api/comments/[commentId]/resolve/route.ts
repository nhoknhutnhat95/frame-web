import { requireAssetAccess, toObjectId } from "@/server/permissions/access";
import { getCommentWithAsset, toggleResolveComment } from "@/server/comments/comment-service";
import { recordActivity } from "@/server/activity/activity-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";
import { commentViewerFor } from "@/server/db/serialize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Toggles resolved state. */
export async function POST(
  _request: Request,
  ctx: RouteContext<"/api/comments/[commentId]/resolve">,
) {
  try {
    const { commentId } = await ctx.params;
    const { assetId } = await getCommentWithAsset(commentId);
    const access = await requireAssetAccess(assetId, "video.view");
    const viewer = commentViewerFor(access);

    const toggled = await toggleResolveComment({
      commentId: toObjectId(commentId, "comment id"),
      userId: access.user.id,
      canModerate: viewer.canModerate,
      canComment: viewer.canComment,
    });

    // Resolving is a decision about somebody else's note, so it says which way
    // it went rather than that the row was touched.
    await recordActivity({
      projectId: access.asset.projectId,
      assetId: access.asset._id,
      actor: { type: "user", userId: access.user.id },
      action: "comment.resolved",
      entityType: "comment",
      entityId: commentId,
      summary:
        toggled.status === "resolved"
          ? `Đánh dấu xong một bình luận trên "${access.asset.displayName}"`
          : `Mở lại một bình luận trên "${access.asset.displayName}"`,
    });

    return jsonOk(toggled);
  } catch (error) {
    return handleRouteError(error, { action: "comment.resolve" });
  }
}
