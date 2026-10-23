import { requireAdmin } from "@/server/admin/admin-role";
import { restoreUser } from "@/server/admin/admin-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Gives a deleted account back (D158). */
export async function POST(
  _request: Request,
  ctx: RouteContext<"/api/admin/users/[userId]/restore">,
) {
  try {
    const admin = await requireAdmin();
    const { userId } = await ctx.params;
    await restoreUser(userId, admin.id);
    return jsonOk({ ok: true });
  } catch (error) {
    return handleRouteError(error, { action: "admin.user.restore" });
  }
}
