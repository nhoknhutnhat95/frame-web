import { markAllRead } from "@/server/notifications/notification-service";
import { requireSession } from "@/server/auth/session";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const user = await requireSession();
    const count = await markAllRead(user.id);

    return jsonOk({ markedRead: count });
  } catch (error) {
    return handleRouteError(error, { action: "notification.mark_all_read" });
  }
}
