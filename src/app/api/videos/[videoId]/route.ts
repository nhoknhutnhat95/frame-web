import { ObjectId } from "mongodb";
import { updateVideoSchema } from "@/schemas/workflow";
import { resolveFolder } from "@/server/folders/folder-service";
import { getVersion } from "@/server/videos/version-service";
import { workflowCapabilitiesFor } from "@/server/workflow/capabilities";
import { deleteRefusalReason, mayDeleteVideo } from "@/lib/video-deletion";
import { forbidden } from "@/lib/errors";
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

    // Carried on the detail route only. A client that draws review buttons has
    // to know which ones this viewer may press, and asking per video in a list
    // would be the same answer computed a hundred times.
    const current = context.video.currentAssetId
      ? await getVersion(context.video.currentAssetId)
      : null;

    return jsonOk({
      ...(await getVideoDto(context.video, {
        clientOnly: context.isClientReviewerOnly,
        viewer: { userId: context.user.id, projectRoles: context.projectRoles },
      })),
      capabilities: workflowCapabilitiesFor(context, current),
    });
  } catch (error) {
    return handleRouteError(error, { action: "video.get" });
  }
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/videos/[videoId]">) {
  try {
    const { videoId } = await ctx.params;
    const changes = updateVideoSchema.parse(await readJsonBody(request));

    // Archiving is an admin action; moving belongs to whoever arranges the
    // project; editing metadata is a creator action.
    const capability = changes.lifecycleStatus
      ? "video.archive"
      : changes.folderId !== undefined && Object.keys(changes).length === 1
        ? "folder.manage"
        : "video.updateMetadata";
    const context = await requireVideoContext(videoId, capability);

    // The destination is resolved against this video's own project, so a
    // folder id from somewhere else is a 404 rather than a cross-project move.
    const destination =
      changes.folderId === undefined
        ? undefined
        : await resolveFolder(context.project._id, changes.folderId);

    const updated = await updateVideo(
      context.video,
      {
        ...changes,
        tagIds: changes.tagIds?.map((id) => new ObjectId(id)),
        folderId: destination === undefined ? undefined : (destination?._id ?? null),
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

    return jsonOk(
      await getVideoDto(updated, {
        clientOnly: context.isClientReviewerOnly,
        viewer: { userId: context.user.id, projectRoles: context.projectRoles },
      }),
    );
  } catch (error) {
    return handleRouteError(error, { action: "video.update" });
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/videos/[videoId]">) {
  try {
    const { videoId } = await ctx.params;
    // Viewing is the floor; the rest of the rule needs the record, so the
    // capability alone cannot answer it.
    const context = await requireVideoContext(videoId, "video.view");

    const current = context.video.currentAssetId
      ? await getVersion(context.video.currentAssetId)
      : null;

    const facts = {
      canArchiveAny: context.capabilities.has("video.archive"),
      canDeleteOwnDraft: context.capabilities.has("video.deleteOwnDraft"),
      actorUserId: context.user.id,
      createdById: context.video.createdBy,
      status: current?.workflowStatus ?? null,
    };
    // The same function the card reads before drawing the button, so the screen
    // and the server cannot disagree about who may do this.
    if (!mayDeleteVideo(facts)) throw forbidden(deleteRefusalReason(facts));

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
