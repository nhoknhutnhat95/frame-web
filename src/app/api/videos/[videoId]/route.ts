import { ObjectId } from "mongodb";
import { updateVideoSchema } from "@/schemas/workflow";
import { requireVideoContext } from "@/server/permissions/permission-service";
import { getVideoDto, softDeleteVideo, updateVideo } from "@/server/videos/video-service";
import { recordActivity } from "@/server/activity/activity-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonOk, noContent, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: RouteContext<"/api/videos/[videoId]">) {
  try {
    const { videoId } = await ctx.params;
    const context = await requireVideoContext(videoId, "video.view");
    return jsonOk(await getVideoDto(context.video, { clientOnly: context.isClientReviewerOnly }));
  } catch (error) {
    return handleRouteError(error, { action: "video.get" });
  }
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/videos/[videoId]">) {
  try {
    const { videoId } = await ctx.params;
    const changes = updateVideoSchema.parse(await readJsonBody(request));

    // Archiving is an admin action; editing metadata is a creator action.
    const capability = changes.lifecycleStatus ? "video.archive" : "video.updateMetadata";
    const context = await requireVideoContext(videoId, capability);

    const updated = await updateVideo(
      context.video,
      {
        ...changes,
        tagIds: changes.tagIds?.map((id) => new ObjectId(id)),
      },
      context.user.id,
    );

    await recordActivity({
      workspaceId: context.workspace._id,
      projectId: context.project._id,
      videoId: updated._id,
      actor: { type: "user", userId: context.user.id },
      action: changes.lifecycleStatus ? "video.archived" : "video.renamed",
      entityType: "video",
      entityId: idToString(updated._id),
      summary: changes.lifecycleStatus
        ? `Set "${updated.title}" to ${changes.lifecycleStatus}`
        : `Updated "${updated.title}"`,
      metadata: { fields: Object.keys(changes).join(",") },
    });

    return jsonOk(await getVideoDto(updated, { clientOnly: context.isClientReviewerOnly }));
  } catch (error) {
    return handleRouteError(error, { action: "video.update" });
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/videos/[videoId]">) {
  try {
    const { videoId } = await ctx.params;
    const context = await requireVideoContext(videoId, "video.archive");

    await softDeleteVideo(context.video, context.user.id);

    await recordActivity({
      workspaceId: context.workspace._id,
      projectId: context.project._id,
      videoId: context.video._id,
      actor: { type: "user", userId: context.user.id },
      action: "video.archived",
      entityType: "video",
      entityId: idToString(context.video._id),
      summary: `Deleted the video "${context.video.title}"`,
    });

    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "video.delete" });
  }
}
