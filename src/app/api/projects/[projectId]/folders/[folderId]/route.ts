import { updateFolderSchema } from "@/schemas/workflow";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import {
  deleteFolder,
  moveFolder,
  renameFolder,
  requireFolder,
  resolveFolder,
} from "@/server/folders/folder-service";
import { recordActivity } from "@/server/activity/activity-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, noContent, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/folders/[folderId]">,
) {
  try {
    const { projectId, folderId } = await ctx.params;
    const input = updateFolderSchema.parse(await readJsonBody(request));

    const context = await requireProjectContext(projectId);
    assertCan(context, "folder.manage");

    let folder = await requireFolder(context.project._id, folderId);
    const before = folder.name;

    if (input.name != null && input.name !== folder.name) {
      folder = await renameFolder(folder, input.name);
      await recordActivity({
        projectId: context.project._id,
        actor: { type: "user", userId: context.user.id },
        action: "folder.renamed",
        entityType: "folder",
        entityId: idToString(folder._id),
        summary: `Đổi tên thư mục "${before}" thành "${folder.name}"`,
      });
    }

    // `undefined` means the caller said nothing about the parent; null and
    // "root" both mean the project root, which is a real destination.
    if (input.parentFolderId !== undefined) {
      const destination = await resolveFolder(context.project._id, input.parentFolderId);
      const moved = await moveFolder(folder, destination);
      if (moved.parentFolderId !== folder.parentFolderId) {
        await recordActivity({
          projectId: context.project._id,
          actor: { type: "user", userId: context.user.id },
          action: "folder.moved",
          entityType: "folder",
          entityId: idToString(folder._id),
          summary: destination
            ? `Chuyển thư mục "${folder.name}" vào "${destination.name}"`
            : `Chuyển thư mục "${folder.name}" ra thư mục gốc`,
        });
      }
      folder = moved;
    }

    return jsonOk({
      id: idToString(folder._id),
      projectId: idToString(folder.projectId),
      parentFolderId: folder.parentFolderId ? idToString(folder.parentFolderId) : null,
      name: folder.name,
      ancestorIds: folder.ancestorIds.map(idToString),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    return handleRouteError(error, { action: "folder.update" });
  }
}

export async function DELETE(
  _request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/folders/[folderId]">,
) {
  try {
    const { projectId, folderId } = await ctx.params;
    const context = await requireProjectContext(projectId);
    assertCan(context, "folder.manage");

    const folder = await requireFolder(context.project._id, folderId);
    const lifted = await deleteFolder(folder);

    await recordActivity({
      projectId: context.project._id,
      actor: { type: "user", userId: context.user.id },
      action: "folder.deleted",
      entityType: "folder",
      entityId: idToString(folder._id),
      summary: `Xoá thư mục "${folder.name}"`,
      metadata: { movedFolders: lifted.movedFolders, movedVideos: lifted.movedVideos },
    });

    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "folder.delete" });
  }
}
