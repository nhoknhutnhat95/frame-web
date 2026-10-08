import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { listAssignableReviewers } from "@/server/projects/reviewer-assignment";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The reviewers a video can be assigned to.
 *
 * Deliberately separate from `/members`: assigning a reviewer is a creator
 * action, but reading the member roster is not. This returns ids and display
 * names only — no login name, no role list, no invitations — and `video.updateMetadata`
 * keeps client reviewers and plain viewers out.
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/reviewers">,
) {
  try {
    const { projectId } = await ctx.params;
    const context = await requireProjectContext(projectId);
    assertCan(context, "video.updateMetadata");

    return jsonOk(await listAssignableReviewers(context.project._id));
  } catch (error) {
    return handleRouteError(error, { action: "project.reviewer.list" });
  }
}
