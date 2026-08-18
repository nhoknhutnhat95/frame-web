import "server-only";
import type { ObjectId } from "mongodb";
import { SEARCH_GROUP_LIMIT } from "@/lib/constants";
import { assetsCollection, projectsCollection } from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import type { SearchResultsDto } from "@/types/dto";

/**
 * Workspace-scoped search over project and asset names.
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
}

export async function searchWorkspace({
  workspaceId,
  workspaceSlug,
  query,
}: SearchInput): Promise<SearchResultsDto> {
  const trimmed = query.trim();
  if (!trimmed) return { projects: [], assets: [] };

  const pattern = new RegExp(escapeRegex(trimmed), "i");

  const projects = await projectsCollection();
  const assets = await assetsCollection();

  const [projectDocs, assetDocs] = await Promise.all([
    projects
      .find({
        workspaceId,
        $or: [{ name: pattern }, { description: pattern }],
      })
      .sort({ updatedAt: -1 })
      .limit(SEARCH_GROUP_LIMIT)
      .toArray(),
    assets
      .find({
        workspaceId,
        status: { $nin: ["deleted"] },
        $or: [{ displayName: pattern }, { originalName: pattern }],
      })
      .sort({ updatedAt: -1 })
      .limit(SEARCH_GROUP_LIMIT)
      .toArray(),
  ]);

  return {
    projects: projectDocs.map((project) => ({
      id: idToString(project._id),
      name: project.name,
      description: project.description,
      accent: project.accent,
      workspaceSlug,
    })),
    assets: assetDocs.map((asset) => ({
      id: idToString(asset._id),
      projectId: idToString(asset.projectId),
      displayName: asset.displayName,
      posterUrl: asset.posterKey ? `/api/assets/${idToString(asset._id)}/poster` : null,
      durationMs: asset.durationMs,
      workspaceSlug,
    })),
  };
}
