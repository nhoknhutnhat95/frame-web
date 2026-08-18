import { requireAssetAccess, toObjectId } from "@/server/permissions/access";
import { getCommentWithAsset, toggleResolveComment } from "@/server/comments/comment-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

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
    const { user, role } = await requireAssetAccess(assetId, "comment.view");

    return jsonOk(
      await toggleResolveComment({
        commentId: toObjectId(commentId, "comment id"),
        userId: user.id,
        role,
      }),
    );
  } catch (error) {
    return handleRouteError(error, { action: "comment.resolve" });
  }
}
