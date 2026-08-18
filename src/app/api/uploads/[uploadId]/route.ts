import { requireSession } from "@/server/auth/session";
import { cancelUpload, getSessionStatus } from "@/server/upload/upload-service";
import { handleRouteError, jsonOk, noContent } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Resume support: reports which chunks the server already holds. */
export async function GET(_request: Request, ctx: RouteContext<"/api/uploads/[uploadId]">) {
  try {
    const { uploadId } = await ctx.params;
    const user = await requireSession();
    return jsonOk(await getSessionStatus(uploadId, user.id));
  } catch (error) {
    return handleRouteError(error, { action: "upload.session.status" });
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/uploads/[uploadId]">) {
  try {
    const { uploadId } = await ctx.params;
    const user = await requireSession();
    await cancelUpload(uploadId, user.id);
    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "upload.cancel" });
  }
}
