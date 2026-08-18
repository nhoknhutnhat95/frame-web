import { searchQuerySchema } from "@/schemas/auth";
import { requireWorkspaceAction } from "@/server/permissions/access";
import { searchWorkspace } from "@/server/search/search-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const input = searchQuerySchema.parse({
      q: url.searchParams.get("q") ?? "",
      workspaceId: url.searchParams.get("workspaceId") ?? "",
    });

    const { workspace } = await requireWorkspaceAction(input.workspaceId, "workspace.view");
    const results = await searchWorkspace({
      workspaceId: workspace._id,
      workspaceSlug: workspace.slug,
      query: input.q,
    });

    return jsonOk(results);
  } catch (error) {
    return handleRouteError(error, { action: "search.query" });
  }
}
