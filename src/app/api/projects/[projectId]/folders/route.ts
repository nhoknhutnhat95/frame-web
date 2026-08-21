import { createFolderSchema } from "@/schemas/workflow";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import {
  breadcrumbFor,
  createFolder,
  listFolders,
  resolveFolder,
} from "@/server/folders/folder-service";
import { visibleVideoIdsFor } from "@/server/folders/folder-visibility";
import { recordActivity } from "@/server/activity/activity-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/folders">,
) {
  try {
    const { projectId } = await ctx.params;
    const url = new URL(request.url);
    const context = await requireProjectContext(projectId);
    assertCan(context, "project.view");

    const parent = await resolveFolder(context.project._id, url.searchParams.get("parentFolderId"));

    return jsonOk({
      items: await listFolders({
        projectId: context.project._id,
        parentFolderId: parent?._id ?? null,
        visibleVideoIds: await visibleVideoIdsFor(context),
        posterUrlFor: (assetId) => `/api/assets/${idToString(assetId)}/poster`,
      }),
      breadcrumb: await breadcrumbFor(parent),
    });
  } catch (error) {
    return handleRouteError(error, { action: "folder.list" });
  }
}

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/folders">,
) {
  try {
    const { projectId } = await ctx.params;
    const input = createFolderSchema.parse(await readJsonBody(request));

    const context = await requireProjectContext(projectId);
    assertCan(context, "folder.manage");

    const parent = await resolveFolder(context.project._id, input.parentFolderId);
    const folder = await createFolder({
      project: context.project,
      name: input.name,
      parent,
      createdBy: context.user.id,
    });

    await recordActivity({
      workspaceId: context.workspace._id,
      projectId: context.project._id,
      actor: { type: "user", userId: context.user.id },
      action: "folder.created",
      entityType: "folder",
      entityId: idToString(folder._id),
      summary: parent
        ? `Created the folder "${folder.name}" inside "${parent.name}"`
        : `Created the folder "${folder.name}"`,
    });

    return jsonCreated({
      id: idToString(folder._id),
      projectId: idToString(folder.projectId),
      parentFolderId: folder.parentFolderId ? idToString(folder.parentFolderId) : null,
      name: folder.name,
      ancestorIds: folder.ancestorIds.map(idToString),
      itemCount: 0,
      byteSize: 0,
      previewPosterUrls: [],
      createdAt: folder.createdAt.toISOString(),
      updatedAt: folder.updatedAt.toISOString(),
    });
  } catch (error) {
    return handleRouteError(error, { action: "folder.create" });
  }
}
