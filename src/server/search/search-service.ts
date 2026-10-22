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
import { mediaKindOf } from "@/lib/media-kind";
import { idToString } from "@/server/db/serialize";
import { clientViewOf } from "@/server/workflow/transition-policy";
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
  query: string;
  /** Projects the viewer may open, or "all" for an installation admin. */
  projectScope: ObjectId[] | "all";
  /** Projects where the viewer is only a client reviewer. */
  clientOnlyProjectIds: Set<string>;
}

const EMPTY: SearchResultsDto = { projects: [], assets: [] };

/**
 * Names for the projects a page of hits came from.
 *
 * One query for the whole page rather than one per row, and only the names:
 * a result is a line of text, and a project document would be the largest
 * thing fetched to render the smallest part of one.
 */
async function resolveProjectNames(ids: ObjectId[]): Promise<Map<string, string>> {
  const unique = [...new Map(ids.map((id) => [idToString(id), id])).values()];
  if (unique.length === 0) return new Map();

  const projects = await projectsCollection();
  const rows = await projects.find({ _id: { $in: unique } }, { projection: { name: 1 } }).toArray();
  return new Map(rows.map((project) => [idToString(project._id), project.name]));
}

export async function searchEverything({
  query,
  projectScope,
  clientOnlyProjectIds,
}: SearchInput): Promise<SearchResultsDto> {
  const trimmed = query.trim();
  if (!trimmed) return EMPTY;
  if (projectScope !== "all" && projectScope.length === 0) return EMPTY;

  const pattern = new RegExp(escapeRegex(trimmed), "i");
  const scope = projectScope === "all" ? {} : { _id: { $in: projectScope } };
  const videoScope = projectScope === "all" ? {} : { projectId: { $in: projectScope } };

  const projects = await projectsCollection();
  const videos = await videosCollection();

  const projectFilter: Filter<ProjectDocument> = {
    ...scope,
    $or: [{ name: pattern }, { description: pattern }],
  };

  const videoFilter: Filter<VideoDocument> = {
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
    currentIds.length > 0 ? await assets.find({ _id: { $in: currentIds } }).toArray() : [];
  const versionById = new Map(versions.map((version) => [idToString(version._id), version]));

  // A client sees a card through the newest version that reached them, which
  // is not always its newest (D148), so every version of their hits is read.
  const clientVideoIds = videoDocs
    .filter((video) => clientOnlyProjectIds.has(idToString(video.projectId)))
    .map((video) => video._id);
  const clientRows = (
    clientVideoIds.length > 0
      ? await assets
          .find({ videoId: { $in: clientVideoIds }, status: { $ne: "deleted" } })
          .sort({ _id: -1 })
          .toArray()
      : []
  ) as AssetVersionDocument[];
  const rowsByVideo = new Map<string, AssetVersionDocument[]>();
  for (const row of clientRows) {
    const key = idToString(row.videoId);
    rowsByVideo.set(key, [...(rowsByVideo.get(key) ?? []), row]);
  }

  const visible = videoDocs
    .map((video) => ({
      video,
      version: clientOnlyProjectIds.has(idToString(video.projectId))
        ? (clientViewOf(rowsByVideo.get(idToString(video._id)) ?? [])?.version ?? null)
        : video.currentAssetId
          ? ((versionById.get(idToString(video.currentAssetId)) ??
              null) as AssetVersionDocument | null)
          : null,
    }))
    // A video with no version this reader may see is not a search result.
    .filter(({ version }) => version != null)
    .slice(0, SEARCH_GROUP_LIMIT);

  // Which project each hit sits in. A result list crosses every project the
  // viewer is in, and two projects can hold a "Teaser 30s" — the name is what
  // tells them apart, and it is the first thing anybody asks of a search hit.
  const projectNames = await resolveProjectNames(visible.map(({ video }) => video.projectId));

  return {
    projects: projectDocs.map((project) => ({
      id: idToString(project._id),
      name: project.name,
      description: project.description,
      accent: project.accent,
    })),
    assets: visible.map(({ video, version }) => ({
      id: idToString(video._id),
      projectId: idToString(video.projectId),
      projectName: projectNames.get(idToString(video.projectId)) ?? "",
      displayName: video.title,
      // Taken from the version rather than the card, which is where the file is.
      kind: mediaKindOf(version!),
      workflowStatus: version?.workflowStatus ?? null,
      posterUrl:
        version?.posterKey != null ? `/api/assets/${idToString(version!._id)}/poster` : null,
      durationMs: version?.durationMs ?? null,
    })),
  };
}
