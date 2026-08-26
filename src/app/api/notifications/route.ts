import { listNotifications } from "@/server/notifications/notification-service";
import { requireSession } from "@/server/auth/session";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const user = await requireSession();

    const page = await listNotifications({
      // Always the signed-in user: one person can never read another's inbox.
      recipientId: user.id,
      unreadOnly: url.searchParams.get("unread") === "1",
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 25),
    });

    return jsonOk(page);
  } catch (error) {
    return handleRouteError(error, { action: "notification.list" });
  }
}
