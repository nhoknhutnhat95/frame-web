import { addMemberSchema } from "@/schemas/workflow";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { addProjectMember, listProjectMembers } from "@/server/projects/project-member-service";
import { recordActivity } from "@/server/activity/activity-service";
import { namedRoles } from "@/server/activity/wording";
import { displayNameFor } from "@/server/db/users";
import { notify } from "@/server/notifications/notification-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/members">,
) {
  try {
    const { projectId } = await ctx.params;
    const context = await requireProjectContext(projectId);
    // Everyone in the project may read the roster; only an administrator may
    // change it, which the other methods on this route still require.
    assertCan(context, "project.members.view");
    return jsonOk({ items: await listProjectMembers(context.project) });
  } catch (error) {
    return handleRouteError(error, { action: "project.member.list" });
  }
}

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/members">,
) {
  try {
    const { projectId } = await ctx.params;
    const input = addMemberSchema.parse(await readJsonBody(request));

    const context = await requireProjectContext(projectId);
    assertCan(context, "project.members.manage");

    const member = await addProjectMember({
      project: context.project,
      userId: input.userId,
      roles: input.roles,
      invitedBy: context.user.id,
    });

    await recordActivity({
      projectId: context.project._id,
      actor: { type: "user", userId: context.user.id },
      action: "member.joined",
      entityType: "member",
      entityId: idToString(member._id),
      summary: `Thêm ${await displayNameFor(member.userId)} vào "${context.project.name}" với vai trò ${namedRoles(input.roles)}`,
      metadata: { roles: input.roles.join(",") },
    });

    await notify({
      recipientIds: [input.userId],
      projectId: context.project._id,
      actorId: context.user.id,
      type: "member.added",
      title: "Bạn được thêm vào một dự án",
      body: `Bạn đã có quyền xem "${context.project.name}".`,
      href: `/projects/${idToString(context.project._id)}`,
      dedupeKey: `member-added:${idToString(context.project._id)}:${input.userId}`,
    });

    return jsonCreated({ id: idToString(member._id), roles: member.roles });
  } catch (error) {
    return handleRouteError(error, { action: "project.member.add" });
  }
}
