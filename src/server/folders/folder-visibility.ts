import "server-only";
import { ObjectId } from "mongodb";
import { assetsCollection, videosCollection } from "@/server/db/collections";
import { hasReachedClient } from "@/server/workflow/transition-policy";
import type { ProjectContext } from "@/server/permissions/permission-service";
import type { VideoVersionFields } from "@/server/db/collections";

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
    .find({ projectId: context.project._id, lifecycleStatus: "active" }, { projection: { _id: 1 } })
    .toArray();

  if (!context.isClientReviewerOnly) return rows.map((row) => row._id);
  if (rows.length === 0) return [];

  // A video is a client's to count once any version of it reached them — the
  // one they asked changes on stays theirs while a newer one is with the team
  // (D148) — so every version is read, not only the newest.
  const assets = await assetsCollection();
  const versions = await assets
    .find(
      { videoId: { $in: rows.map((row) => row._id) }, status: { $ne: "deleted" } },
      { projection: { videoId: 1, workflowStatus: 1, clientSubmittedAt: 1 } },
    )
    .toArray();

  const reached = new Set(
    versions
      .filter((row) => {
        const version = row as Partial<VideoVersionFields> & { videoId?: ObjectId };
        return (
          version.workflowStatus != null &&
          hasReachedClient({
            workflowStatus: version.workflowStatus,
            clientSubmittedAt: version.clientSubmittedAt ?? null,
          })
        );
      })
      .map((row) => String((row as { videoId?: ObjectId }).videoId)),
  );

  return rows.filter((row) => reached.has(row._id.toHexString())).map((row) => row._id);
}
