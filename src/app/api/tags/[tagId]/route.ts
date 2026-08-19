import { ObjectId } from "mongodb";
import { ERROR_CODES, notFound } from "@/lib/errors";
import { updateTagSchema } from "@/schemas/workflow";
import { tagsCollection } from "@/server/db/collections";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { archiveTag, updateTag } from "@/server/tags/tag-service";
import { recordActivity } from "@/server/activity/activity-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonOk, noContent, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Access is derived from the tag's project, never from the request body. */
async function loadTagContext(tagId: string) {
  if (!ObjectId.isValid(tagId)) throw notFound(ERROR_CODES.NOT_FOUND, "Tag not found");

  const tags = await tagsCollection();
  const tag = await tags.findOne({ _id: new ObjectId(tagId) });
  if (!tag) throw notFound(ERROR_CODES.NOT_FOUND, "Tag not found");

  const context = await requireProjectContext(tag.projectId);
  assertCan(context, "tag.manage");
  return { tag, context };
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/tags/[tagId]">) {
  try {
    const { tagId } = await ctx.params;
    const changes = updateTagSchema.parse(await readJsonBody(request));
    const { tag, context } = await loadTagContext(tagId);

    const updated = await updateTag(tag._id, changes, context.user.id);

    await recordActivity({
      workspaceId: context.workspace._id,
      projectId: context.project._id,
      actor: { type: "user", userId: context.user.id },
      action: "tag.updated",
      entityType: "tag",
      entityId: idToString(tag._id),
      summary: `Renamed a tag to "${updated.name}"`,
    });

    return jsonOk({
      id: idToString(updated._id),
      name: updated.name,
      color: updated.color,
      videoCount: 0,
      createdAt: updated.createdAt.toISOString(),
    });
  } catch (error) {
    return handleRouteError(error, { action: "tag.update" });
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/tags/[tagId]">) {
  try {
    const { tagId } = await ctx.params;
    const { tag, context } = await loadTagContext(tagId);

    await archiveTag(tag._id, context.user.id);

    await recordActivity({
      workspaceId: context.workspace._id,
      projectId: context.project._id,
      actor: { type: "user", userId: context.user.id },
      action: "tag.archived",
      entityType: "tag",
      entityId: idToString(tag._id),
      summary: `Archived the tag "${tag.name}"`,
    });

    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "tag.archive" });
  }
}
