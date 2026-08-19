import { badRequest } from "@/lib/errors";
import { requireWorkspaceContext } from "@/server/permissions/permission-service";
import { getAdminOverview, getMyWorkDashboard } from "@/server/dashboard/dashboard-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const workspaceId = new URL(request.url).searchParams.get("workspaceId");
    if (!workspaceId) throw badRequest("workspaceId is required");

    const context = await requireWorkspaceContext(workspaceId);
    const myWork = await getMyWorkDashboard(context);

    // The workspace overview is admin-only, so it is simply absent otherwise.
    const overview = context.isWorkspaceAdmin ? await getAdminOverview(context) : null;

    return jsonOk({ myWork, overview });
  } catch (error) {
    return handleRouteError(error, { action: "dashboard.get" });
  }
}
