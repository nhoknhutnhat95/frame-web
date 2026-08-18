import { requireSession } from "@/server/auth/session";
import { completeUpload } from "@/server/upload/upload-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Assembly plus ffprobe and poster generation can take a while on a large file.
export const maxDuration = 300;

export async function POST(
  _request: Request,
  ctx: RouteContext<"/api/uploads/[uploadId]/complete">,
) {
  try {
    const { uploadId } = await ctx.params;
    const user = await requireSession();
    return jsonOk(await completeUpload(uploadId, user.id));
  } catch (error) {
    return handleRouteError(error, { action: "upload.complete" });
  }
}
