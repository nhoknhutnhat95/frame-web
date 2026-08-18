import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReviewScreen } from "@/components/review/review-screen";
import { env } from "@/lib/env";
import { requireAssetAccess, requireWorkspaceBySlug } from "@/server/permissions/access";
import { getAssetDto, listAssetIdsForProject } from "@/server/assets/asset-service";
import { listComments } from "@/server/comments/comment-service";
import { roleCan } from "@/server/permissions/roles";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: PageProps<"/w/[workspaceSlug]/projects/[projectId]/assets/[assetId]">): Promise<Metadata> {
  try {
    const { assetId } = await params;
    const { asset } = await requireAssetAccess(assetId, "asset.view");
    return { title: asset.displayName };
  } catch {
    return { title: "Review" };
  }
}

export default async function AssetReviewPage({
  params,
}: PageProps<"/w/[workspaceSlug]/projects/[projectId]/assets/[assetId]">) {
  const { workspaceSlug, projectId, assetId } = await params;

  const { workspace } = await requireWorkspaceBySlug(workspaceSlug);
  const { asset, project, role, user } = await requireAssetAccess(assetId, "asset.view");

  // The URL must describe the real hierarchy; a mismatched id is a 404, not a
  // silent redirect that would confirm the resource exists elsewhere.
  if (!asset.workspaceId.equals(workspace._id) || asset.projectId.toHexString() !== projectId) {
    notFound();
  }

  const [assetDto, comments, siblingIds] = await Promise.all([
    getAssetDto(asset),
    listComments({ assetId: asset._id, viewer: { userId: user.id, role } }),
    listAssetIdsForProject(asset._id ? project._id : project._id),
  ]);

  const basePath = `/w/${workspace.slug}/projects/${projectId}/assets`;
  const index = siblingIds.indexOf(assetId);

  return (
    <ReviewScreen
      asset={assetDto}
      comments={comments}
      pollIntervalMs={env().COMMENT_POLL_INTERVAL_MS}
      canComment={roleCan(role, "comment.create")}
      canShare={roleCan(role, "share.manage")}
      projectName={project.name}
      projectHref={`/w/${workspace.slug}/projects/${projectId}`}
      position={index >= 0 ? index + 1 : 1}
      total={siblingIds.length}
      previousHref={index > 0 ? `${basePath}/${siblingIds[index - 1]}` : null}
      nextHref={
        index >= 0 && index < siblingIds.length - 1 ? `${basePath}/${siblingIds[index + 1]}` : null
      }
    />
  );
}
