import { createCommentSchema, listCommentsQuerySchema } from "@/schemas/comment";
import { requireAssetAccess } from "@/server/permissions/access";
import { createComment, listComments } from "@/server/comments/comment-service";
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

    const { asset, user, role } = await requireAssetAccess(assetId, "comment.view");
    const comments = await listComments({
      assetId: asset._id,
      viewer: { userId: user.id, role },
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
    const { asset, user, role } = await requireAssetAccess(assetId, "comment.create");

    const comment = await createComment({
      asset,
      author: { type: "user", userId: user.id },
      body: input.body,
      timeMs: input.timeMs,
      visibility: input.visibility,
      annotation: input.annotation ?? null,
      viewer: { userId: user.id, role },
    });

    return jsonCreated(comment);
  } catch (error) {
    return handleRouteError(error, { action: "comment.create" });
  }
}
