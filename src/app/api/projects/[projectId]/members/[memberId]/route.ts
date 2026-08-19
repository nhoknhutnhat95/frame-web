import { updateMemberSchema } from "@/schemas/workflow";
import {
  assertCan,
  requireProjectContext,
  toObjectId,
} from "@/server/permissions/permission-service";
import {
  removeProjectMember,
  setMemberStatus,
  updateMemberRoles,
} from "@/server/projects/project-member-service";
import { recordActivity } from "@/server/activity/activity-service";
import { notify } from "@/server/notifications/notification-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonOk, noContent, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/members/[memberId]">,
) {
  try {
    const { projectId, memberId } = await ctx.params;
    const changes = updateMemberSchema.parse(await readJsonBody(request));

    const context = await requireProjectContext(projectId);
    assertCan(context, "project.members.manage");

    const id = toObjectId(memberId, "member id");

    if (changes.roles) {
      const updated = await updateMemberRoles(context.project, id, changes.roles, context.user.id);

      await recordActivity({
        workspaceId: context.workspace._id,
        projectId: context.project._id,
        actor: { type: "user", userId: context.user.id },
        action: "member.roles_changed",
        entityType: "member",
        entityId: idToString(id),
        summary: `Changed a member's roles to ${changes.roles.join(", ")}`,
        metadata: { roles: changes.roles.join(",") },
      });

      // A permission change is always worth telling someone about, so this is
      // one of the notification types a project mute cannot suppress.
      await notify({
        recipientIds: [updated.userId],
        workspaceId: context.workspace._id,
        projectId: context.project._id,
        actorId: context.user.id,
        type: "member.roles_changed",
        title: "Your access changed",
        body: `Your roles on "${context.project.name}" are now ${changes.roles.join(", ")}.`,
        href: `/w/${context.workspace.slug}/projects/${idToString(context.project._id)}`,
      });
    }

    if (changes.status) {
      await setMemberStatus(context.project, id, changes.status, context.user.id);

      await recordActivity({
        workspaceId: context.workspace._id,
        projectId: context.project._id,
        actor: { type: "user", userId: context.user.id },
        action: "member.suspended",
        entityType: "member",
        entityId: idToString(id),
        summary: `Set a member to ${changes.status}`,
      });
    }

    return jsonOk({ ok: true });
  } catch (error) {
    return handleRouteError(error, { action: "project.member.update" });
  }
}

export async function DELETE(
  _request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/members/[memberId]">,
) {
  try {
    const { projectId, memberId } = await ctx.params;
    const context = await requireProjectContext(projectId);
    assertCan(context, "project.members.manage");

    const id = toObjectId(memberId, "member id");
    await removeProjectMember(context.project, id, context.user.id);

    await recordActivity({
      workspaceId: context.workspace._id,
      projectId: context.project._id,
      actor: { type: "user", userId: context.user.id },
      action: "member.removed",
      entityType: "member",
      entityId: idToString(id),
      summary: `Removed a member from "${context.project.name}"`,
    });

    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "project.member.remove" });
  }
}
