import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReviewScreen } from "@/components/review/review-screen";
import { env } from "@/lib/env";
import { requireAssetAccess, requireWorkspaceBySlug } from "@/server/permissions/access";
import { getAssetDto, listAssetIdsForProject } from "@/server/assets/asset-service";
import { commentViewerFor } from "@/server/db/serialize";
import { listComments } from "@/server/comments/comment-service";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: PageProps<"/w/[workspaceSlug]/projects/[projectId]/assets/[assetId]">): Promise<Metadata> {
  try {
    const { assetId } = await params;
    const { asset } = await requireAssetAccess(assetId, "video.view");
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
  const assetAccess = await requireAssetAccess(assetId, "video.view");
  const { asset, project, capabilities } = assetAccess;

  // The URL must describe the real hierarchy; a mismatched id is a 404, not a
  // silent redirect that would confirm the resource exists elsewhere.
  if (!asset.workspaceId.equals(workspace._id) || asset.projectId.toHexString() !== projectId) {
    notFound();
  }

  const [assetDto, comments, siblingIds] = await Promise.all([
    getAssetDto(asset),
    listComments({ assetId: asset._id, viewer: commentViewerFor(assetAccess) }),
    listAssetIdsForProject(project._id),
  ]);

  const basePath = `/w/${workspace.slug}/projects/${projectId}/assets`;
  const index = siblingIds.indexOf(assetId);

  return (
    <ReviewScreen
      asset={assetDto}
      comments={comments}
      pollIntervalMs={env().COMMENT_POLL_INTERVAL_MS}
      canComment={capabilities.has("comment.internal") || capabilities.has("comment.client")}
      canShare={capabilities.has("share.manage")}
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
