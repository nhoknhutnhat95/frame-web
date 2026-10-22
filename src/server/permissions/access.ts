import "server-only";
import { ObjectId } from "mongodb";
import { ERROR_CODES, notFound } from "@/lib/errors";
import {
  assetsCollection,
  projectsCollection,
  type AssetDocument,
  type AssetVersionDocument,
  type ProjectDocument,
} from "@/server/db/collections";
import { requireSession } from "@/server/auth/session";
import {
  assertCan,
  hideBehindNotFound,
  listAccessibleProjectIds,
  requireProjectContext,
  toObjectId,
  type ProjectContext,
} from "@/server/permissions/permission-service";
import type { Capability } from "@/server/permissions/role-definitions";
import { hasReachedClient } from "@/server/workflow/transition-policy";

/**
 * Resource-shaped authorization entry points.
 *
 * These are the doors the routes and pages knock on; the decisions themselves
 * come from `permission-service.ts`, so there is exactly one permission model
 * in the codebase rather than an MVP one and a Phase 2 one drifting apart.
 */

export { toObjectId };

export type ProjectAccess = ProjectContext;

export interface AssetAccess extends ProjectAccess {
  asset: AssetDocument;
}

export async function requireProjectAccess(
  projectId: string | ObjectId,
  capability: Capability,
): Promise<ProjectAccess> {
  const context = await requireProjectContext(projectId);
  assertCan(context, capability);
  return context;
}

/**
 * Asset access derives the project from the asset, never from the request, and
 * hides an asset in another tenant behind the same 404 as one that is missing.
 */
export async function requireAssetAccess(
  assetId: string | ObjectId,
  capability: Capability,
): Promise<AssetAccess> {
  await requireSession();
  const id = typeof assetId === "string" ? toObjectId(assetId, "asset id") : assetId;

  const assets = await assetsCollection();
  const asset = await assets.findOne({ _id: id, status: { $ne: "deleted" } });
  if (!asset) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

  const context = await hideBehindNotFound(
    () => requireProjectContext(asset.projectId),
    ERROR_CODES.ASSET_NOT_FOUND,
    "Không tìm thấy nội dung",
  );
  assertCan(context, capability);

  // Every /api/assets route comes through here, so the client-privacy rule is
  // applied once rather than per route: stream, poster, comments and metadata
  // all refuse a version that never reached the client. The refusal is a 404
  // so the existence of a draft is not disclosed either.
  if (context.isClientReviewerOnly) {
    const version = asset as Partial<AssetVersionDocument>;
    // An asset with no workflow status predates the Phase 2 migration; it is
    // not client-visible until the migration has classified it.
    if (
      version.workflowStatus == null ||
      !hasReachedClient({
        workflowStatus: version.workflowStatus,
        clientSubmittedAt: version.clientSubmittedAt ?? null,
      })
    ) {
      throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");
    }
  }

  return { ...context, asset };
}

/** Projects the user may open. A listing shows these and nothing else. */
export async function listVisibleProjects(userId: string): Promise<ProjectDocument[]> {
  const scope = await listAccessibleProjectIds(userId);
  if (scope.length === 0) return [];

  const projects = await projectsCollection();
  return projects.find({ _id: { $in: scope } }).toArray();
}
