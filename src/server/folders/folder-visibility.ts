import "server-only";
import { ObjectId } from "mongodb";
import { assetsCollection, videosCollection } from "@/server/db/collections";
import { isClientVisibleStatus } from "@/server/workflow/transition-policy";
import type { ProjectContext } from "@/server/permissions/permission-service";
import type { VideoVersionWorkflowStatus } from "@/server/db/collections";

/**
 * Which videos in a project this viewer may see at all.
 *
 * A folder's item count and size are computed from this list rather than from
 * the folder's true contents. Counting everything would hand a client reviewer
 * the one fact the whole client-visibility rule exists to withhold: that
 * internal drafts are in there. A folder they cannot see into reports zero.
 */
export async function visibleVideoIdsFor(context: ProjectContext): Promise<ObjectId[]> {
  const videos = await videosCollection();
  const rows = await videos
    .find(
      { projectId: context.project._id, lifecycleStatus: "active" },
      { projection: { _id: 1, currentAssetId: 1 } },
    )
    .toArray();

  if (!context.isClientReviewerOnly) return rows.map((row) => row._id);

  const currentIds = rows
    .map((row) => row.currentAssetId)
    .filter((id): id is ObjectId => id != null);
  if (currentIds.length === 0) return [];

  const assets = await assetsCollection();
  const versions = await assets
    .find({ _id: { $in: currentIds } }, { projection: { _id: 1, workflowStatus: 1 } })
    .toArray();

  const statusByAsset = new Map(
    versions.map((version) => [
      version._id.toHexString(),
      (version as { workflowStatus?: VideoVersionWorkflowStatus }).workflowStatus ?? null,
    ]),
  );

  return rows
    .filter((row) => {
      const status = row.currentAssetId
        ? statusByAsset.get(row.currentAssetId.toHexString())
        : null;
      return status != null && isClientVisibleStatus(status);
    })
    .map((row) => row._id);
}
