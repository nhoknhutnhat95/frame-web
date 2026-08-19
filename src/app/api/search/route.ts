import { searchQuerySchema } from "@/schemas/auth";
import { requireWorkspaceAction } from "@/server/permissions/access";
import {
  listAccessibleProjectIds,
  listClientOnlyProjectIds,
} from "@/server/permissions/permission-service";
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

    const { workspace, user, role } = await requireWorkspaceAction(
      input.workspaceId,
      "workspace.view",
    );

    // Workspace membership alone is not permission to see every title in it.
    const [projectScope, clientOnlyProjectIds] = await Promise.all([
      listAccessibleProjectIds(workspace._id, user.id, role),
      listClientOnlyProjectIds(workspace._id, user.id, role),
    ]);

    const results = await searchWorkspace({
      workspaceId: workspace._id,
      workspaceSlug: workspace.slug,
      query: input.q,
      projectScope,
      clientOnlyProjectIds,
    });

    return jsonOk(results);
  } catch (error) {
    return handleRouteError(error, { action: "search.query" });
  }
}
