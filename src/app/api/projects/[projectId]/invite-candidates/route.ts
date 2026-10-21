import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { listInviteCandidates } from "@/server/projects/project-member-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The accounts to pick from when inviting somebody to this project (D145).
 *
 * Asked of the people who may change who is in it, and nobody else: the
 * project's roster is everyone's to read, the installation's accounts are not.
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/invite-candidates">,
) {
  try {
    const { projectId } = await ctx.params;
    const context = await requireProjectContext(projectId);
    assertCan(context, "project.members.manage");
    return jsonOk({ items: await listInviteCandidates(context.project._id) });
  } catch (error) {
    return handleRouteError(error, { action: "invitation.candidates" });
  }
}
