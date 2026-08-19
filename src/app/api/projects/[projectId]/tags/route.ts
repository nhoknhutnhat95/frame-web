import { createTagSchema } from "@/schemas/workflow";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { createTag, listTags } from "@/server/tags/tag-service";
import { recordActivity } from "@/server/activity/activity-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: RouteContext<"/api/projects/[projectId]/tags">) {
  try {
    const { projectId } = await ctx.params;
    const context = await requireProjectContext(projectId);
    assertCan(context, "project.view");
    return jsonOk({ items: await listTags(context.project._id) });
  } catch (error) {
    return handleRouteError(error, { action: "tag.list" });
  }
}

export async function POST(request: Request, ctx: RouteContext<"/api/projects/[projectId]/tags">) {
  try {
    const { projectId } = await ctx.params;
    const input = createTagSchema.parse(await readJsonBody(request));

    const context = await requireProjectContext(projectId);
    assertCan(context, "tag.manage");

    const tag = await createTag({
      project: context.project,
      name: input.name,
      color: input.color,
      createdBy: context.user.id,
    });

    await recordActivity({
      workspaceId: context.workspace._id,
      projectId: context.project._id,
      actor: { type: "user", userId: context.user.id },
      action: "tag.created",
      entityType: "tag",
      entityId: idToString(tag._id),
      summary: `Created the tag "${tag.name}"`,
    });

    return jsonCreated({
      id: idToString(tag._id),
      name: tag.name,
      color: tag.color,
      videoCount: 0,
      createdAt: tag.createdAt.toISOString(),
    });
  } catch (error) {
    return handleRouteError(error, { action: "tag.create" });
  }
}
