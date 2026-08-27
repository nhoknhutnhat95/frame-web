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
import { memberRoles } from "@/server/projects/project-member-service";
import { namedRoles } from "@/server/activity/wording";
import { displayNameFor } from "@/server/db/users";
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
      const before = await memberRoles(context.project._id, id);
      const updated = await updateMemberRoles(context.project, id, changes.roles, context.user.id);
      const who = await displayNameFor(updated.userId);

      await recordActivity({
        projectId: context.project._id,
        actor: { type: "user", userId: context.user.id },
        action: "member.roles_changed",
        entityType: "member",
        entityId: idToString(id),
        // Both sides of the change, in the words the screen uses. The log keeps
        // no more than this sentence, so what it does not say is lost.
        summary: `Đổi vai trò của ${who} từ ${namedRoles(before)} sang ${namedRoles(changes.roles)}`,
        metadata: { roles: changes.roles.join(",") },
      });

      // A permission change is always worth telling someone about, so this is
      // one of the notification types a project mute cannot suppress.
      await notify({
        recipientIds: [updated.userId],
        projectId: context.project._id,
        actorId: context.user.id,
        type: "member.roles_changed",
        title: "Quyền của bạn đã thay đổi",
        body: `Vai trò của bạn ở "${context.project.name}" giờ là ${namedRoles(changes.roles)}.`,
        href: `/projects/${idToString(context.project._id)}`,
      });
    }

    if (changes.status) {
      const member = await setMemberStatus(context.project, id, changes.status, context.user.id);
      const who = await displayNameFor(member.userId);

      await recordActivity({
        projectId: context.project._id,
        actor: { type: "user", userId: context.user.id },
        action: "member.suspended",
        entityType: "member",
        entityId: idToString(id),
        summary:
          changes.status === "suspended"
            ? `Tạm ngưng ${who} khỏi "${context.project.name}"`
            : `Cho ${who} vào lại "${context.project.name}"`,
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
    const removed = await removeProjectMember(context.project, id, context.user.id);
    const who = await displayNameFor(removed.userId);

    await recordActivity({
      projectId: context.project._id,
      actor: { type: "user", userId: context.user.id },
      action: "member.removed",
      entityType: "member",
      entityId: idToString(id),
      summary: `Gỡ ${who} khỏi "${context.project.name}"`,
    });

    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "project.member.remove" });
  }
}
