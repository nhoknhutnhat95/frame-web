import { requireAdmin } from "@/server/admin/admin-role";
import { listActivity } from "@/server/activity/activity-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdmin();
    const url = new URL(request.url);

    // Unscoped on purpose: this is the one reader that sees every project, and
    // the only one that sees the events which belong to no project at all —
    // an account being created, or made an administrator.
    const page = await listActivity({
      visibleProjectIds: "all",
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 50),
    });

    return jsonOk(page);
  } catch (error) {
    return handleRouteError(error, { action: "admin.activity.list" });
  }
}
