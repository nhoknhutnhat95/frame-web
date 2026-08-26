import { deleteProjectSchema, updateProjectSchema } from "@/schemas/project";
import {
  assetsCollection,
  foldersCollection,
  projectMembersCollection,
  shareLinksCollection,
} from "@/server/db/collections";
import { requireProjectAccess } from "@/server/permissions/access";
import {
  deleteProjectCascade,
  getProjectDto,
  updateProject,
} from "@/server/projects/project-service";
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
    const { project, capabilities } = await requireProjectAccess(projectId, "project.view");

    const [assets, folders, members, shareLinks] = await Promise.all([
      assetsCollection(),
      foldersCollection(),
      projectMembersCollection(),
      shareLinksCollection(),
    ]);

    const [storage, folderCount, memberCount, shareLinkCount] = await Promise.all([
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
    ]);

    return jsonOk({
      ...(await getProjectDto(project)),
      storageBytes: storage[0]?.bytes ?? 0,
      folderCount,
      memberCount,
      shareLinkCount,
      // Project-wide, so it is answered once here rather than per asset: a
      // client that draws an upload button has to know whether this viewer may
      // press it.
      capabilities: { canUploadVersion: capabilities.has("version.upload") },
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

    return jsonOk(await updateProject(project._id, changes, user.id));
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
    await deleteProjectCascade(project, user.id);

    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "project.delete" });
  }
}
