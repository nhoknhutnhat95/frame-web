import { forbidden } from "@/lib/errors";
import { createCommentSchema, listCommentsQuerySchema } from "@/schemas/comment";
import { requireAssetAccess } from "@/server/permissions/access";
import { createComment, listComments } from "@/server/comments/comment-service";
import {
  isClientResponse,
  readableAudiences,
  resolveWriteAudience,
} from "@/server/comments/comment-audience";
import { commentViewerFor } from "@/server/db/serialize";
import { recordClientResponse } from "@/server/workflow/client-response";
import { announceComment } from "@/server/comments/comment-notifications";
import { recordActivity } from "@/server/activity/activity-service";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: RouteContext<"/api/assets/[assetId]/comments">) {
  try {
    const { assetId } = await ctx.params;
    const url = new URL(request.url);
    const query = listCommentsQuerySchema.parse({
      sort: url.searchParams.get("sort") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
    });

    const access = await requireAssetAccess(assetId, "video.view");

    const comments = await listComments({
      assetId: access.asset._id,
      viewer: commentViewerFor(access),
      // Filtered in the query, not after: the player polls this endpoint, so a
      // render-time filter would still hand internal notes to a client.
      audiences: readableAudiences(access),
      sort: query.sort,
      status: query.status,
    });

    return jsonOk({ items: comments });
  } catch (error) {
    return handleRouteError(error, { action: "comment.list" });
  }
}

export async function POST(request: Request, ctx: RouteContext<"/api/assets/[assetId]/comments">) {
  try {
    const { assetId } = await ctx.params;
    const input = createCommentSchema.parse(await readJsonBody(request));

    const access = await requireAssetAccess(assetId, "video.view");

    if (
      !access.capabilities.has("comment.internal") &&
      !access.capabilities.has("comment.client")
    ) {
      throw forbidden("Bạn không bình luận được vào nội dung này");
    }

    // The stored audience is decided here, never taken from the request body.
    const audience = resolveWriteAudience(access, input.audience);

    const comment = await createComment({
      asset: access.asset,
      author: { type: "user", userId: access.user.id },
      body: input.body,
      timeMs: input.timeMs,
      audience,
      annotation: input.annotation ?? null,
      textAnchor: input.textAnchor ?? null,
      viewer: commentViewerFor(access),
    });

    // A client reviewer's first comment stops the auto-approval clock.
    const isFirstClientResponse = isClientResponse(access, audience)
      ? await recordClientResponse(access.asset._id, access.user.id)
      : false;

    // Everyone the comment concerns hears of it, once (D149).
    await announceComment(access.asset._id, {
      id: comment.id,
      body: comment.body,
      audience,
      author: { userId: access.user.id, isClient: access.isClientReviewerOnly },
      isFirstClientResponse,
    });

    await recordActivity({
      projectId: access.asset.projectId,
      assetId: access.asset._id,
      actor: { type: "user", userId: access.user.id },
      action: "comment.created",
      entityType: "comment",
      entityId: comment.id,
      summary: `Bình luận vào "${access.asset.displayName}"`,
      // Never the words themselves: an internal note reaching a client through
      // the feed would be the same leak as showing them the thread.
      clientVisible: audience === "client" || audience === "public",
    });

    return jsonCreated(comment);
  } catch (error) {
    return handleRouteError(error, { action: "comment.create" });
  }
}
