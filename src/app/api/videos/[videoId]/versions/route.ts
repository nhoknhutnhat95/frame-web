import { assertCan, requireVideoContext } from "@/server/permissions/permission-service";
import { listVersions } from "@/server/videos/version-service";
import { serializeVersion } from "@/server/videos/video-service";
import { clientViewOf, hasReachedClient } from "@/server/workflow/transition-policy";
import { resolveUserNames } from "@/server/db/users";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Version history. A client reviewer only sees versions that reached them. */
export async function GET(_request: Request, ctx: RouteContext<"/api/videos/[videoId]/versions">) {
  try {
    const { videoId } = await ctx.params;
    const context = await requireVideoContext(videoId);
    assertCan(context, "video.view");

    const all = await listVersions(context.video._id);
    const visible = context.isClientReviewerOnly ? all.filter(hasReachedClient) : all;
    // For a client, current is the newest they have had (D148).
    const view = context.isClientReviewerOnly ? clientViewOf(visible) : null;
    const clientView = view
      ? { versionId: view.version._id, isBeingRevised: view.isBeingRevised }
      : null;

    const names = await resolveUserNames(visible.map((version) => version.uploadedBy));

    return jsonOk({
      items: visible.map((version) =>
        serializeVersion(version, context.video, {
          uploadedByName: names.get(version.uploadedBy) ?? null,
          clientView,
        }),
      ),
    });
  } catch (error) {
    return handleRouteError(error, { action: "version.list" });
  }
}
