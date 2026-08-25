import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ObjectId } from "mongodb";
import { VideoReviewScreen } from "@/components/workflow/video-review-screen";
import { env } from "@/lib/env";
import { requireWorkspaceContextBySlug } from "@/server/permissions/permission-service";
import { guardPage } from "@/server/http/page-guard";
import { requireVideoContext } from "@/server/permissions/permission-service";
import { commentViewerFor } from "@/server/db/serialize";
import { listComments } from "@/server/comments/comment-service";
import { readableAudiences } from "@/server/comments/comment-audience";
import { listVersions, listFeedbackResolutions } from "@/server/videos/version-service";
import { serializeVersion } from "@/server/videos/video-service";
import { listDecisions, serializeDecisions } from "@/server/workflow/decision-service";
import { getLatestRequest, serializeReviewRequest } from "@/server/workflow/review-request-service";
import { workflowCapabilitiesFor } from "@/server/workflow/capabilities";
import { isClientVisibleStatus } from "@/server/workflow/transition-policy";
import { listVideos } from "@/server/videos/video-service";
import { resolveUserNames } from "@/server/db/users";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: PageProps<"/w/[workspaceSlug]/projects/[projectId]/videos/[videoId]">): Promise<Metadata> {
  try {
    const { videoId } = await params;
    const context = await requireVideoContext(videoId, "video.view");
    return { title: context.video.title };
  } catch {
    return { title: "Review" };
  }
}

export default async function VideoReviewPage({
  params,
  searchParams,
}: PageProps<"/w/[workspaceSlug]/projects/[projectId]/videos/[videoId]">) {
  const { workspaceSlug, projectId, videoId } = await params;
  const query = await searchParams;

  const returnTo = `/w/${workspaceSlug}/projects/${projectId}/videos/${videoId}`;
  const { workspace } = await guardPage(() => requireWorkspaceContextBySlug(workspaceSlug), {
    returnTo,
  });
  const context = await guardPage(() => requireVideoContext(videoId, "video.view"), {
    returnTo,
  });

  // The URL must describe the real hierarchy.
  if (
    !context.video.workspaceId.equals(workspace._id) ||
    context.video.projectId.toHexString() !== projectId
  ) {
    notFound();
  }

  const allVersions = await listVersions(context.video._id);

  // A client reviewer only ever sees versions that reached the client stage.
  const versions = context.isClientReviewerOnly
    ? allVersions.filter((version) => isClientVisibleStatus(version.workflowStatus))
    : allVersions;

  if (versions.length === 0) notFound();

  const requestedVersionId = typeof query.version === "string" ? query.version : null;
  const selected =
    (requestedVersionId && ObjectId.isValid(requestedVersionId)
      ? versions.find((version) => version._id.toHexString() === requestedVersionId)
      : undefined) ??
    versions.find((version) => context.video.currentAssetId?.equals(version._id)) ??
    versions[0];

  // Whether a *new* version may be uploaded is a question about the newest one,
  // never about whichever the link happened to open.
  const current =
    versions.find((version) => context.video.currentAssetId?.equals(version._id)) ?? null;

  // Comments belong to the version the reviewer is looking at, never merged.
  const viewer = commentViewerFor(context);
  const audiences = readableAudiences(context);

  const [comments, decisions, request, resolutions, names] = await Promise.all([
    listComments({ assetId: selected._id, viewer, audiences }),
    listDecisions(selected._id, {
      stages: context.isClientReviewerOnly ? ["client"] : undefined,
    }).then(serializeDecisions),
    getLatestRequest(selected._id),
    listFeedbackResolutions(selected._id),
    resolveUserNames(versions.map((version) => version.uploadedBy)),
  ]);

  const sourceComments = selected.basedOnAssetId
    ? await listComments({
        assetId: selected.basedOnAssetId,
        viewer,
        audiences,
      })
    : [];

  // Sibling videos, for prev/next navigation within the project.
  const siblings = await listVideos({
    projectId: context.project._id,
    clientVisibleOnly: context.isClientReviewerOnly,
    limit: 100,
    viewer: { userId: context.user.id, projectRoles: context.projectRoles },
  });
  const order = siblings.items.map((entry) => entry.id);
  const index = order.indexOf(videoId);
  const basePath = `/w/${workspace.slug}/projects/${projectId}/videos`;

  return (
    <VideoReviewScreen
      workspaceSlug={workspace.slug}
      projectId={projectId}
      projectName={context.project.name}
      video={{
        id: context.video._id.toHexString(),
        title: context.video.title,
        currentVersionId: context.video.currentAssetId?.toHexString() ?? null,
      }}
      versions={versions.map((version) =>
        serializeVersion(version, context.video, {
          uploadedByName: names.get(version.uploadedBy) ?? null,
        }),
      )}
      selectedVersion={serializeVersion(selected, context.video, {
        uploadedByName: names.get(selected.uploadedBy) ?? null,
      })}
      comments={comments}
      sourceComments={sourceComments}
      decisions={decisions}
      resolutions={resolutions}
      request={request ? serializeReviewRequest(request) : null}
      pollIntervalMs={env().COMMENT_POLL_INTERVAL_MS}
      capabilities={workflowCapabilitiesFor(context, selected, current)}
      canComment={
        context.capabilities.has("comment.internal") || context.capabilities.has("comment.client")
      }
      canShare={context.capabilities.has("share.manage")}
      defaultAudience={context.isClientReviewerOnly ? "client" : "internal"}
      position={index >= 0 ? index + 1 : 1}
      total={order.length}
      previousHref={index > 0 ? `${basePath}/${order[index - 1]}` : null}
      nextHref={index >= 0 && index < order.length - 1 ? `${basePath}/${order[index + 1]}` : null}
    />
  );
}
