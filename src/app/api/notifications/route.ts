import { badRequest } from "@/lib/errors";
import { listNotifications } from "@/server/notifications/notification-service";
import { requireWorkspaceContext } from "@/server/permissions/permission-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const workspaceId = url.searchParams.get("workspaceId");
    if (!workspaceId) throw badRequest("workspaceId is required");

    const context = await requireWorkspaceContext(workspaceId);

    const page = await listNotifications({
      // Always the signed-in user: one person can never read another's inbox.
      recipientId: context.user.id,
      workspaceId: context.workspace._id,
      unreadOnly: url.searchParams.get("unread") === "1",
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 25),
    });

    return jsonOk(page);
  } catch (error) {
    return handleRouteError(error, { action: "notification.list" });
  }
}
