import { listAssetsQuerySchema } from "@/schemas/asset";
import { requireProjectAccess } from "@/server/permissions/access";
import { listAssets } from "@/server/assets/asset-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/assets">,
) {
  try {
    const { projectId } = await ctx.params;
    const url = new URL(request.url);
    const query = listAssetsQuerySchema.parse({
      sort: url.searchParams.get("sort") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
    });

    const { project } = await requireProjectAccess(projectId, "asset.view");
    return jsonOk(await listAssets({
      projectId: project._id,
      sort: query.sort,
      limit: query.limit,
      cursor: query.cursor,
    }));
  } catch (error) {
    return handleRouteError(error, { action: "asset.list" });
  }
}
