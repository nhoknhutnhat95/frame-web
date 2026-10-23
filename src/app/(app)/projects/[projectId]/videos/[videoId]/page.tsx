import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ObjectId } from "mongodb";
import { VideoReviewScreen } from "@/components/workflow/video-review-screen";
import { env } from "@/lib/env";
import { guardPage } from "@/server/http/page-guard";
import { requireVideoContext } from "@/server/permissions/permission-service";
import { commentViewerFor } from "@/server/db/serialize";
import { listComments } from "@/server/comments/comment-service";
import { readableAudiences } from "@/server/comments/comment-audience";
import {
  listDeletedVersions,
  listVersions,
  listFeedbackResolutions,
} from "@/server/videos/version-service";
import { serializeVersion } from "@/server/videos/video-service";
import { listDecisions, serializeDecisions } from "@/server/workflow/decision-service";
import { getLatestRequest, serializeReviewRequest } from "@/server/workflow/review-request-service";
import { workflowCapabilitiesFor } from "@/server/workflow/capabilities";
import { clientViewOf, hasReachedClient } from "@/server/workflow/transition-policy";
import { listVideos } from "@/server/videos/video-service";
import { scriptSourceFor } from "@/server/script/script-view";
import { resolveUserNames } from "@/server/db/users";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: PageProps<"/projects/[projectId]/videos/[videoId]">): Promise<Metadata> {
  try {
    const { videoId } = await params;
    const context = await requireVideoContext(videoId, "video.view");
    return { title: context.video.title };
  } catch {
    return { title: "Duyệt" };
  }
}

export default async function VideoReviewPage({
  params,
  searchParams,
}: PageProps<"/projects/[projectId]/videos/[videoId]">) {
  const { projectId, videoId } = await params;
  const query = await searchParams;

  const returnTo = `/projects/${projectId}/videos/${videoId}`;
  const context = await guardPage(() => requireVideoContext(videoId, "video.view"), {
    returnTo,
  });

  // The URL must describe the real hierarchy.
  if (context.video.projectId.toHexString() !== projectId) notFound();

  const allVersions = await listVersions(context.video._id);

  // A client reviewer only ever sees versions that were handed to them, and
  // stands on the newest of those: the one they asked changes on, being
  // revised, while a newer one is still with the team (D148).
  const versions = context.isClientReviewerOnly
    ? allVersions.filter(hasReachedClient)
    : allVersions;
  const clientView = context.isClientReviewerOnly ? clientViewOf(versions) : null;
  const clientViewRef = clientView
    ? { versionId: clientView.version._id, isBeingRevised: clientView.isBeingRevised }
    : null;

  if (versions.length === 0) notFound();

  // What counts as current for this reader: the newest version, or for a
  // client the newest they have had.
  const currentId = clientView ? clientView.version._id : context.video.currentAssetId;

  const requestedVersionId = typeof query.version === "string" ? query.version : null;
  const selected =
    (requestedVersionId && ObjectId.isValid(requestedVersionId)
      ? versions.find((version) => version._id.toHexString() === requestedVersionId)
      : undefined) ??
    versions.find((version) => currentId?.equals(version._id)) ??
    versions[0];

  // Whether a *new* version may be uploaded is a question about the newest one,
  // never about whichever the link happened to open.
  const current = versions.find((version) => currentId?.equals(version._id)) ?? null;

  // Comments belong to the version the reviewer is looking at, never merged.
  const viewer = commentViewerFor(context);
  const audiences = readableAudiences(context);

  const [comments, decisions, request, resolutions, names, script, deleted] = await Promise.all([
    listComments({ assetId: selected._id, viewer, audiences }),
    listDecisions(selected._id, {
      stages: context.isClientReviewerOnly ? ["client"] : undefined,
    }).then(serializeDecisions),
    getLatestRequest(selected._id),
    listFeedbackResolutions(selected._id),
    resolveUserNames(versions.map((version) => version.uploadedBy)),
    // The words this was made from, for the panel that floats over the player.
    // Null on a script itself, and on anything that never came from one.
    scriptSourceFor(context.video, selected, { clientOnly: context.isClientReviewerOnly }),
    // Where versions were taken off the card, so the history says so rather
    // than skipping a number (D152).
    listDeletedVersions(context.video._id, { clientOnly: context.isClientReviewerOnly }),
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
  const basePath = `/projects/${projectId}/videos`;

  // Worked out once and read twice: what this viewer may do here, and whether
  // that includes writing a comment. The second used to be its own copy of the
  // rule, which is how two answers to one question start disagreeing.
  const workflowCapabilities = workflowCapabilitiesFor(context, selected, current);

  return (
    <VideoReviewScreen
      projectId={projectId}
      projectName={context.project.name}
      video={{
        id: context.video._id.toHexString(),
        title: context.video.title,
        currentVersionId: currentId?.toHexString() ?? null,
      }}
      versions={versions.map((version) =>
        serializeVersion(version, context.video, {
          uploadedByName: names.get(version.uploadedBy) ?? null,
          clientView: clientViewRef,
        }),
      )}
      deletedVersions={deleted.map((version) => ({
        id: version._id.toHexString(),
        versionNumber: version.versionNumber,
        deletedAt: version.deletedAt?.toISOString() ?? null,
      }))}
      selectedVersion={serializeVersion(selected, context.video, {
        uploadedByName: names.get(selected.uploadedBy) ?? null,
        clientView: clientViewRef,
      })}
      comments={comments}
      sourceComments={sourceComments}
      decisions={decisions}
      resolutions={resolutions}
      script={script}
      request={request ? serializeReviewRequest(request) : null}
      pollIntervalMs={env().COMMENT_POLL_INTERVAL_MS}
      capabilities={workflowCapabilities}
      canComment={workflowCapabilities.canComment}
      canShare={workflowCapabilities.canShare}
      defaultAudience={context.isClientReviewerOnly ? "client" : "internal"}
      position={index >= 0 ? index + 1 : 1}
      total={order.length}
      previousHref={index > 0 ? `${basePath}/${order[index - 1]}` : null}
      nextHref={index >= 0 && index < order.length - 1 ? `${basePath}/${order[index + 1]}` : null}
    />
  );
}
