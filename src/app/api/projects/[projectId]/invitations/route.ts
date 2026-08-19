import { env } from "@/lib/env";
import { createInvitationSchema } from "@/schemas/workflow";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { createInvitation, listInvitations } from "@/server/projects/project-member-service";
import { recordActivity } from "@/server/activity/activity-service";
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
      email: input.email,
      roles: input.roles,
      invitedBy: context.user.id,
    });

    await recordActivity({
      workspaceId: context.workspace._id,
      projectId: context.project._id,
      actor: { type: "user", userId: context.user.id },
      action: "member.invited",
      entityType: "member",
      entityId: idToString(invitation._id),
      summary: `Invited someone to "${context.project.name}" as ${input.roles.join(", ")}`,
      // The address is deliberately not logged in full.
      metadata: { roles: input.roles.join(",") },
    });

    // The link is returned once, for the admin to pass on. Email delivery is
    // out of scope for Phase 2.
    return jsonCreated({
      id: idToString(invitation._id),
      email: invitation.emailNormalized,
      roles: invitation.roles,
      expiresAt: invitation.expiresAt.toISOString(),
      url: `${env().PUBLIC_APP_URL.replace(/\/+$/, "")}/invitations/${token}`,
    });
  } catch (error) {
    return handleRouteError(error, { action: "invitation.create" });
  }
}
