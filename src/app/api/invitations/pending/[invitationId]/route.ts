import { requireSession } from "@/server/auth/session";
import {
  acceptInvitationById,
  declineInvitationById,
} from "@/server/projects/project-member-service";
import { recordActivity } from "@/server/activity/activity-service";
import { projectsCollection } from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { toObjectId } from "@/server/permissions/permission-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Accepts an invitation the person found in the app rather than by link.
 *
 * Not rate limited the way the token route is: an invitation id is only ever
 * handed to the account it belongs to, and the service refuses any id whose
 * address does not match the session, with the same answer it gives for one
 * that does not exist.
 */
export async function POST(
  _request: Request,
  ctx: RouteContext<"/api/invitations/pending/[invitationId]">,
) {
  try {
    const { invitationId } = await ctx.params;
    const user = await requireSession();

    const { projectId } = await acceptInvitationById({
      invitationId: toObjectId(invitationId, "invitation id"),
      userId: user.id,
      username: user.username,
    });

    const projects = await projectsCollection();
    const project = await projects.findOne({ _id: projectId });

    await recordActivity({
      projectId,
      actor: { type: "user", userId: user.id },
      action: "member.joined",
      entityType: "member",
      entityId: user.id,
      summary: `Tham gia "${project?.name ?? "một dự án"}" qua lời mời`,
    });

    // The slug is what the caller needs to navigate; the ids are for logging.
    return jsonOk({
      projectId: idToString(projectId),
    });
  } catch (error) {
    return handleRouteError(error, { action: "invitation.pending.accept" });
  }
}

/**
 * Turns the invitation down.
 *
 * The row leaves the person's list and the id cannot be accepted afterwards.
 * Nothing is written to the project's log: declining is the invitee's business,
 * and the admin sees the invitation's status change on their own list.
 */
export async function DELETE(
  _request: Request,
  ctx: RouteContext<"/api/invitations/pending/[invitationId]">,
) {
  try {
    const { invitationId } = await ctx.params;
    const user = await requireSession();

    const { projectId } = await declineInvitationById({
      invitationId: toObjectId(invitationId, "invitation id"),
      username: user.username,
    });

    return jsonOk({ projectId: idToString(projectId) });
  } catch (error) {
    return handleRouteError(error, { action: "invitation.pending.decline" });
  }
}
