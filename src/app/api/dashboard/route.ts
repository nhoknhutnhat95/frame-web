import { requireSession } from "@/server/auth/session";
import { listProjectIdsWithCapability } from "@/server/permissions/permission-service";
import { getAdminOverview, getMyWorkDashboard } from "@/server/dashboard/dashboard-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireSession();
    const myWork = await getMyWorkDashboard(user);

    // The overview belongs to whoever runs a project, so it is simply absent
    // for someone who runs none.
    const administers = await listProjectIdsWithCapability(user.id, "project.members.manage");
    const overview = administers.length > 0 ? await getAdminOverview(user) : null;

    return jsonOk({ myWork, overview });
  } catch (error) {
    return handleRouteError(error, { action: "dashboard.get" });
  }
}
