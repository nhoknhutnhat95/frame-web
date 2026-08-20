import { requireSession } from "@/server/auth/session";
import { acceptInvitationById } from "@/server/projects/project-member-service";
import { recordActivity } from "@/server/activity/activity-service";
import { projectsCollection, workspacesCollection } from "@/server/db/collections";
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

    const { projectId, workspaceId } = await acceptInvitationById({
      invitationId: toObjectId(invitationId, "invitation id"),
      userId: user.id,
      userEmail: user.email,
    });

    const [projects, workspaces] = await Promise.all([
      projectsCollection(),
      workspacesCollection(),
    ]);
    const [project, workspace] = await Promise.all([
      projects.findOne({ _id: projectId }),
      workspaces.findOne({ _id: workspaceId }),
    ]);

    await recordActivity({
      workspaceId,
      projectId,
      actor: { type: "user", userId: user.id },
      action: "member.joined",
      entityType: "member",
      entityId: user.id,
      summary: `Joined "${project?.name ?? "a project"}" by invitation`,
    });

    // The slug is what the caller needs to navigate; the ids are for logging.
    return jsonOk({
      projectId: idToString(projectId),
      workspaceId: idToString(workspaceId),
      workspaceSlug: workspace?.slug ?? null,
    });
  } catch (error) {
    return handleRouteError(error, { action: "invitation.pending.accept" });
  }
}
