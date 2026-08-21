import { ObjectId } from "mongodb";
import { moveItemsSchema } from "@/schemas/workflow";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import {
  moveFolder,
  moveVideos,
  requireFolder,
  resolveFolder,
} from "@/server/folders/folder-service";
import { recordActivity } from "@/server/activity/activity-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Moves a selection of videos and folders into one destination.
 *
 * One endpoint rather than a request per item, because a selection is a single
 * user action: a half-applied move is a worse outcome than a refused one, and
 * this way the destination is resolved and checked once.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/projects/[projectId]/move">) {
  try {
    const { projectId } = await ctx.params;
    const input = moveItemsSchema.parse(await readJsonBody(request));

    const context = await requireProjectContext(projectId);
    assertCan(context, "folder.manage");

    const destination = await resolveFolder(context.project._id, input.destinationFolderId);

    // Every folder is loaded before anything moves, so an id belonging to
    // another project fails the whole request instead of half of it.
    const folders = await Promise.all(
      (input.folderIds ?? []).map((id) => requireFolder(context.project._id, id)),
    );
    for (const folder of folders) await moveFolder(folder, destination);

    const movedVideos = await moveVideos(
      context.project._id,
      (input.videoIds ?? []).map((id) => new ObjectId(id)),
      destination,
    );

    if (movedVideos > 0 || folders.length > 0) {
      const what = [
        movedVideos > 0 ? `${movedVideos} video${movedVideos === 1 ? "" : "s"}` : null,
        folders.length > 0 ? `${folders.length} folder${folders.length === 1 ? "" : "s"}` : null,
      ]
        .filter(Boolean)
        .join(" and ");

      await recordActivity({
        workspaceId: context.workspace._id,
        projectId: context.project._id,
        actor: { type: "user", userId: context.user.id },
        action: "video.moved",
        entityType: "folder",
        entityId: destination ? idToString(destination._id) : "root",
        summary: destination
          ? `Moved ${what} into "${destination.name}"`
          : `Moved ${what} to the top level`,
      });
    }

    return jsonOk({ movedVideos, movedFolders: folders.length });
  } catch (error) {
    return handleRouteError(error, { action: "folder.move" });
  }
}
