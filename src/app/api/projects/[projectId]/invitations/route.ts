import { env } from "@/lib/env";
import { createInvitationSchema } from "@/schemas/workflow";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { createInvitation, listInvitations } from "@/server/projects/project-member-service";
import { recordActivity } from "@/server/activity/activity-service";
import { namedRoles } from "@/server/activity/wording";
import { notify } from "@/server/notifications/notification-service";
import { findUserIdByUsername } from "@/server/db/users";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/invitations">,
) {
  try {
    const { projectId } = await ctx.params;
    const context = await requireProjectContext(projectId);
    assertCan(context, "project.members.manage");
    return jsonOk({ items: await listInvitations(context.project._id) });
  } catch (error) {
    return handleRouteError(error, { action: "invitation.list" });
  }
}

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/invitations">,
) {
  try {
    const { projectId } = await ctx.params;
    const input = createInvitationSchema.parse(await readJsonBody(request));

    const context = await requireProjectContext(projectId);
    assertCan(context, "project.members.manage");

    const { invitation, token } = await createInvitation({
      project: context.project,
      username: input.username,
      roles: input.roles,
      invitedBy: context.user.id,
    });

    await recordActivity({
      projectId: context.project._id,
      actor: { type: "user", userId: context.user.id },
      action: "member.invited",
      entityType: "member",
      entityId: idToString(invitation._id),
      // The login name is the only thing anybody knows about an invited
      // person, and it is exactly what the reader needs to recognise the
      // invitation.
      summary: `Mời ${invitation.username} vào "${context.project.name}" với vai trò ${namedRoles(input.roles)}`,
      // The name is deliberately kept out of the structured log.
      metadata: { roles: input.roles.join(",") },
    });

    // Nothing leaves the server, so the only way an invitee learns about this
    // is the link or the app itself. When the name already has an account,
    // tell them in the app: they may never be sent the link at all.
    const existingUserId = await findUserIdByUsername(invitation.username);
    if (existingUserId) {
      await notify({
        recipientIds: [existingUserId],
        projectId: context.project._id,
        actorId: context.user.id,
        type: "member.invited",
        title: "Bạn được mời vào một dự án",
        body: `${context.project.name} — nhận lời mời để tham gia với vai trò ${namedRoles(input.roles)}.`,
        // The token is never stored in the clear, so the notification cannot
        // carry the link. It points at the projects page, where the invitation
        // is waiting with its own Accept button.
        href: "/projects",
        dedupeKey: `invitation:${idToString(invitation._id)}`,
      });
    }

    // The link is returned once, for the admin to pass on: nothing here
    // sends it for them.
    return jsonCreated({
      id: idToString(invitation._id),
      username: invitation.username,
      roles: invitation.roles,
      expiresAt: invitation.expiresAt.toISOString(),
      url: `${env().PUBLIC_APP_URL.replace(/\/+$/, "")}/invitations/${token}`,
    });
  } catch (error) {
    return handleRouteError(error, { action: "invitation.create" });
  }
}
