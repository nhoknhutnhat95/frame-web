import {
  assertCan,
  requireProjectContext,
  toObjectId,
} from "@/server/permissions/permission-service";
import { revokeInvitation } from "@/server/projects/project-member-service";
import { handleRouteError, noContent } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/invitations/[invitationId]">,
) {
  try {
    const { projectId, invitationId } = await ctx.params;
    const context = await requireProjectContext(projectId);
    assertCan(context, "project.members.manage");

    await revokeInvitation(
      context.project._id,
      toObjectId(invitationId, "invitation id"),
      context.user.id,
    );
    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "invitation.revoke" });
  }
}
