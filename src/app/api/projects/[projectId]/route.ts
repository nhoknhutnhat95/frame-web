import { deleteProjectSchema, updateProjectSchema } from "@/schemas/project";
import {
  assetsCollection,
  foldersCollection,
  projectMembersCollection,
  shareLinksCollection,
} from "@/server/db/collections";
import { requireProjectAccess } from "@/server/permissions/access";
import {
  assetCountFor,
  deleteProjectCascade,
  getProjectDto,
  updateProject,
} from "@/server/projects/project-service";
import { countProjectQueue } from "@/server/videos/video-service";
import { recordActivity } from "@/server/activity/activity-service";
import { handleRouteError, jsonOk, noContent, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One project, with the totals its overview screen lists.
 *
 * The counts ride along with the project rather than in four more endpoints:
 * the screen shows all of them at once and would otherwise fan out on open.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/projects/[projectId]">) {
  try {
    const { projectId } = await ctx.params;
    const { project, capabilities, user, projectRoles } = await requireProjectAccess(
      projectId,
      "project.view",
    );

    const [assets, folders, members, shareLinks] = await Promise.all([
      assetsCollection(),
      foldersCollection(),
      projectMembersCollection(),
      shareLinksCollection(),
    ]);

    const [storage, folderCount, memberCount, shareLinkCount, queue] = await Promise.all([
      assets
        .aggregate<{ bytes: number }>([
          { $match: { projectId: project._id, status: { $ne: "deleted" } } },
          {
            $group: {
              _id: null,
              // Transcoded copies occupy the disk as well as the original.
              bytes: {
                $sum: {
                  $add: [
                    { $ifNull: ["$byteSize", 0] },
                    { $sum: { $ifNull: ["$renditions.byteSize", []] } },
                  ],
                },
              },
            },
          },
        ])
        .toArray(),
      folders.countDocuments({ projectId: project._id }),
      members.countDocuments({ projectId: project._id, status: "active" }),
      // Revoked links are gone as far as anyone using the app is concerned.
      shareLinks.countDocuments({ projectId: project._id, revokedAt: null }),
      // Per viewer, unlike the rest: whose turn it is depends on who is asking.
      countProjectQueue(project._id, { userId: user.id, projectRoles }),
    ]);

    return jsonOk({
      ...(await getProjectDto(project)),
      storageBytes: storage[0]?.bytes ?? 0,
      folderCount,
      memberCount,
      shareLinkCount,
      inReviewCount: queue.inReview,
      waitingOnViewerCount: queue.waitingOnViewer,
      // What this viewer is here as, which the web reads off the server and a
      // client over HTTP has no other way to learn. Named rather than left to
      // be inferred from which buttons are missing, and a list because one
      // person can hold several roles at once.
      viewerRoles: projectRoles,
      // Project-wide, so they are answered once here rather than per asset: a
      // client that draws a button has to know whether this viewer may press
      // it, and a board full of cards would otherwise ask the same question a
      // hundred times.
      //
      // Deleting is not among them because role alone cannot answer it — a
      // creator may delete their own draft and nothing else — so the two
      // capabilities behind that rule are sent instead, and the rule itself
      // lives in `lib/video-deletion.ts` where both sides read it.
      capabilities: {
        canCreateAsset: capabilities.has("video.create"),
        canUploadVersion: capabilities.has("version.upload"),
        canEditMetadata: capabilities.has("video.updateMetadata"),
        canManageFolders: capabilities.has("folder.manage"),
        canArchiveAny: capabilities.has("video.archive"),
        canDeleteOwnDraft: capabilities.has("video.deleteOwnDraft"),
        canAssignTags: capabilities.has("tag.assign"),
        canManageTags: capabilities.has("tag.manage"),
        // Reading the roster and changing it are different rights: everybody
        // in the project may see who else is on it, the client included, and
        // only an administrator may change who that is.
        canViewMembers: capabilities.has("project.members.view"),
        canManageMembers: capabilities.has("project.members.manage"),
        canShare: capabilities.has("share.manage"),
        canRate: capabilities.has("video.rate"),
        canUpdateProject: capabilities.has("project.update"),
        canArchiveProject: capabilities.has("project.archive"),
        canDeleteProject: capabilities.has("project.delete"),
      },
    });
  } catch (error) {
    return handleRouteError(error, { action: "project.get" });
  }
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/projects/[projectId]">) {
  try {
    const { projectId } = await ctx.params;
    const changes = updateProjectSchema.parse(await readJsonBody(request));

    // Changing status is archive/restore; everything else is a plain edit.
    const action = changes.status ? "project.archive" : "project.update";
    const { project, user } = await requireProjectAccess(projectId, action);

    const updated = await updateProject(project._id, changes, user.id);

    await recordActivity({
      projectId: project._id,
      actor: { type: "user", userId: user.id },
      action: changes.status
        ? changes.status === "archived"
          ? "project.archived"
          : "project.restored"
        : "project.updated",
      entityType: "project",
      entityId: projectId,
      // Both sides of a rename, because nothing else keeps the old name.
      summary: changes.status
        ? `${changes.status === "archived" ? "Lưu trữ" : "Khôi phục"} dự án "${updated.name}"`
        : changes.name && changes.name !== project.name
          ? `Đổi tên dự án "${project.name}" thành "${updated.name}"`
          : `Cập nhật thiết lập của "${updated.name}"`,
    });

    return jsonOk(updated);
  } catch (error) {
    return handleRouteError(error, { action: "project.update" });
  }
}

export async function DELETE(request: Request, ctx: RouteContext<"/api/projects/[projectId]">) {
  try {
    const { projectId } = await ctx.params;
    // Hard delete requires an explicit confirmation flag from the dialog.
    deleteProjectSchema.parse(await readJsonBody(request));

    const { project, user } = await requireProjectAccess(projectId, "project.delete");

    // Counted and written *before* the cascade: afterwards there is nothing
    // left to count, and a line saying only that something was deleted is the
    // least useful line in the log. The entry itself survives — the cascade
    // takes assets, comments, share links and uploads, and deliberately not
    // the record of what happened.
    const assetCount = await assetCountFor(project._id);
    await recordActivity({
      projectId: project._id,
      actor: { type: "user", userId: user.id },
      action: "project.deleted",
      entityType: "project",
      entityId: projectId,
      summary: `Xoá dự án "${project.name}" cùng ${assetCount} nội dung của nó`,
      metadata: { assetCount },
    });

    await deleteProjectCascade(project, user.id);

    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "project.delete" });
  }
}
