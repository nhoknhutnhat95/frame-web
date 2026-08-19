import "server-only";
import type { Filter, ObjectId } from "mongodb";
import { SEARCH_GROUP_LIMIT } from "@/lib/constants";
import {
  assetsCollection,
  projectsCollection,
  videosCollection,
  type AssetVersionDocument,
  type ProjectDocument,
  type VideoDocument,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { isClientVisibleStatus } from "@/server/workflow/transition-policy";
import type { SearchResultsDto } from "@/types/dto";

/**
 * Workspace-scoped search over projects and videos.
 *
 * Two rules shape this. First, results are videos rather than versions: a piece
 * of content with ten revisions is one row, linking to the review screen, not
 * ten rows linking to files. Second, search is a listing like any other and so
 * obeys the same visibility rules — it is scoped to the projects the viewer can
 * actually open, and a client-only member sees nothing that has not reached the
 * client stage. Search is an easy place to leak a draft title.
 *
 * The query is passed to Mongo as a `$regex` built from an escaped literal, so
 * user input can never be interpreted as a regular expression.
 */

export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface SearchInput {
  workspaceId: ObjectId;
  workspaceSlug: string;
  query: string;
  /** Projects the viewer may open, or "all" for a workspace admin. */
  projectScope: ObjectId[] | "all";
  /** Projects where the viewer is only a client reviewer. */
  clientOnlyProjectIds: Set<string>;
}

const EMPTY: SearchResultsDto = { projects: [], assets: [] };

export async function searchWorkspace({
  workspaceId,
  workspaceSlug,
  query,
  projectScope,
  clientOnlyProjectIds,
}: SearchInput): Promise<SearchResultsDto> {
  const trimmed = query.trim();
  if (!trimmed) return EMPTY;
  if (projectScope !== "all" && projectScope.length === 0) return EMPTY;

  const pattern = new RegExp(escapeRegex(trimmed), "i");
  const scope = projectScope === "all" ? {} : { _id: { $in: projectScope } };
  const videoScope =
    projectScope === "all" ? {} : { projectId: { $in: projectScope } };

  const projects = await projectsCollection();
  const videos = await videosCollection();

  const projectFilter: Filter<ProjectDocument> = {
    workspaceId,
    ...scope,
    $or: [{ name: pattern }, { description: pattern }],
  };

  const videoFilter: Filter<VideoDocument> = {
    workspaceId,
    lifecycleStatus: "active",
    ...videoScope,
    $or: [{ title: pattern }, { description: pattern }],
  };

  const [projectDocs, videoDocs] = await Promise.all([
    projects.find(projectFilter).sort({ updatedAt: -1 }).limit(SEARCH_GROUP_LIMIT).toArray(),
    videos
      .find(videoFilter)
      .sort({ updatedAt: -1 })
      // Over-fetch: the client-visibility filter below can only be applied once
      // the current version is known, and it must not shrink the page below the
      // limit for viewers who can see everything.
      .limit(SEARCH_GROUP_LIMIT * 3)
      .toArray(),
  ]);

  const currentIds = videoDocs
    .map((video) => video.currentAssetId)
    .filter((id): id is ObjectId => id != null);

  const assets = await assetsCollection();
  const versions =
    currentIds.length > 0
      ? await assets.find({ _id: { $in: currentIds } }).toArray()
      : [];
  const versionById = new Map(versions.map((version) => [idToString(version._id), version]));

  const visible = videoDocs
    .map((video) => ({
      video,
      version: video.currentAssetId
        ? ((versionById.get(idToString(video.currentAssetId)) ??
            null) as AssetVersionDocument | null)
        : null,
    }))
    // A video with no readable current version is not a search result.
    .filter(({ video, version }) => {
      if (!version) return false;
      if (!clientOnlyProjectIds.has(idToString(video.projectId))) return true;
      return version.workflowStatus != null && isClientVisibleStatus(version.workflowStatus);
    })
    .slice(0, SEARCH_GROUP_LIMIT);

  return {
    projects: projectDocs.map((project) => ({
      id: idToString(project._id),
      name: project.name,
      description: project.description,
      accent: project.accent,
      workspaceSlug,
    })),
    assets: visible.map(({ video, version }) => ({
      id: idToString(video._id),
      projectId: idToString(video.projectId),
      displayName: video.title,
      posterUrl:
        version?.posterKey != null ? `/api/assets/${idToString(version!._id)}/poster` : null,
      durationMs: version?.durationMs ?? null,
      workspaceSlug,
    })),
  };
}
