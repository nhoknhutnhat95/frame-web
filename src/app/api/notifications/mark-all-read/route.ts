import { badRequest } from "@/lib/errors";
import { markAllRead } from "@/server/notifications/notification-service";
import { requireWorkspaceContext } from "@/server/permissions/permission-service";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await readJsonBody(request)) as { workspaceId?: string };
    if (!body?.workspaceId) throw badRequest("workspaceId is required");

    const context = await requireWorkspaceContext(body.workspaceId);
    const count = await markAllRead(context.user.id, context.workspace._id);

    return jsonOk({ markedRead: count });
  } catch (error) {
    return handleRouteError(error, { action: "notification.mark_all_read" });
  }
}
