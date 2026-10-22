import { ObjectId } from "mongodb";
import { updateVideoSchema } from "@/schemas/workflow";
import { resolveFolder } from "@/server/folders/folder-service";
import { getVersion, listVersions } from "@/server/videos/version-service";
import { clientViewOf } from "@/server/workflow/transition-policy";
import { deleteNewestVersion } from "@/server/videos/version-deletion";
import { workflowCapabilitiesFor } from "@/server/workflow/capabilities";
import { deleteRefusalReason, deleteRemoves, mayDeleteVideo } from "@/lib/video-deletion";
import { describeVideoChange } from "@/server/videos/describe-change";
import { forbidden } from "@/lib/errors";
import { requireVideoContext } from "@/server/permissions/permission-service";
import { getVideoDto, softDeleteVideo, updateVideo } from "@/server/videos/video-service";
import { recordActivity } from "@/server/activity/activity-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: RouteContext<"/api/videos/[videoId]">) {
  try {
    const { videoId } = await ctx.params;
    const context = await requireVideoContext(videoId, "video.view");

    // Carried on the detail route only. A client that draws review buttons has
    // to know which ones this viewer may press, and asking per video in a list
    // would be the same answer computed a hundred times.
    //
    // For a client, the version they are shown: the newest may be one they
    // cannot see (D148).
    const current = context.isClientReviewerOnly
      ? (clientViewOf(await listVersions(context.video._id))?.version ?? null)
      : context.video.currentAssetId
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
    // project; filing under a tag is everybody's; editing metadata is a
    // creator action. Each is decided by what the request actually changes,
    // so tagging does not quietly require the right to rename.
    const only = (field: keyof typeof changes) =>
      changes[field] !== undefined && Object.keys(changes).length === 1;

    const capability = changes.lifecycleStatus
      ? "video.archive"
      : only("folderId")
        ? "folder.manage"
        : only("tagIds")
          ? "tag.assign"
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

    // What actually changed, in the words somebody reading the log would use.
    // Every edit used to be filed as `Updated "IMG_7402"`, which is the same
    // line whether a title was fixed, a reviewer swapped or a tag put on — and
    // two of them in a row said nothing at all about what happened.
    const described = await describeVideoChange(context.video, updated, {
      ...changes,
      destinationName: destination?.name ?? null,
    });

    await recordActivity({
      projectId: context.project._id,
      videoId: updated._id,
      actor: { type: "user", userId: context.user.id },
      action: described.action,
      entityType: "video",
      entityId: idToString(updated._id),
      summary: described.summary,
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

/**
 * Deleting.
 *
 * One route, because "delete this" is one intent: what it takes depends on what
 * is there, and only the server knows that for certain. A card standing on more
 * than one version loses its newest — the comments and decisions on the ones
 * below belong to the people who wrote them, not to whoever last uploaded. A
 * card standing on one version has nothing to fall back to, so it goes.
 */
export async function DELETE(request: Request, ctx: RouteContext<"/api/videos/[videoId]">) {
  try {
    const { videoId } = await ctx.params;
    // Viewing is the floor; the rest of the rule needs the record, so the
    // capability alone cannot answer it.
    const context = await requireVideoContext(videoId, "video.view");

    const line = await listVersions(context.video._id);
    const newest = line[0] ?? null;
    const removes = deleteRemoves(line.length);

    const facts = {
      canArchiveAny: context.capabilities.has("video.archive"),
      canDeleteOwnDraft: context.capabilities.has("video.deleteOwnDraft"),
      actorUserId: context.user.id,
      createdById: context.video.createdBy,
      status: newest?.workflowStatus ?? null,
    };
    // The same function the card reads before drawing the button, so the screen
    // and the server cannot disagree about who may do this.
    if (!mayDeleteVideo(facts)) throw forbidden(deleteRefusalReason(facts));

    if (removes === "version") {
      // Sent by the card so that an upload nobody on this page saw is refused
      // rather than silently deleted in place of the version they meant.
      const expected = new URL(request.url).searchParams.get("versionId") ?? undefined;
      const { removed, current } = await deleteNewestVersion(
        context.video,
        context.user.id,
        expected,
      );

      await recordActivity({
        projectId: context.project._id,
        videoId: context.video._id,
        assetId: removed._id,
        actor: { type: "user", userId: context.user.id },
        action: "version.deleted",
        entityType: "version",
        entityId: idToString(removed._id),
        summary: `Xoá v${removed.versionNumber} của "${context.video.title}"`,
        metadata: { versionNumber: removed.versionNumber, fellBackTo: current.versionNumber },
      });

      return jsonOk({
        removed: "version" as const,
        versionNumber: removed.versionNumber,
        currentVersionNumber: current.versionNumber,
      });
    }

    await softDeleteVideo(context.video, context.user.id);

    await recordActivity({
      projectId: context.project._id,
      videoId: context.video._id,
      actor: { type: "user", userId: context.user.id },
      action: "video.archived",
      entityType: "video",
      entityId: idToString(context.video._id),
      summary: `Xoá nội dung "${context.video.title}"`,
    });

    return jsonOk({ removed: "asset" as const });
  } catch (error) {
    return handleRouteError(error, { action: "video.delete" });
  }
}
