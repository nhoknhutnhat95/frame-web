import { ERROR_CODES, notFound } from "@/lib/errors";
import { notificationUpdateSchema } from "@/schemas/workflow";
import { requireSession } from "@/server/auth/session";
import { setNotificationRead } from "@/server/notifications/notification-service";
import { toObjectId } from "@/server/permissions/permission-service";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/notifications/[notificationId]">,
) {
  try {
    const { notificationId } = await ctx.params;
    const input = notificationUpdateSchema.parse(await readJsonBody(request));
    const user = await requireSession();

    const updated = await setNotificationRead(
      toObjectId(notificationId, "notification id"),
      user.id,
      input.isRead,
    );
    if (!updated) throw notFound(ERROR_CODES.NOT_FOUND, "Không tìm thấy thông báo");

    return jsonOk({ ok: true });
  } catch (error) {
    return handleRouteError(error, { action: "notification.update" });
  }
}
