import { ObjectId } from "mongodb";
import {
  assetsCollection,
  projectMembersCollection,
  videosCollection,
  workspaceMembersCollection,
  type AssetVersionDocument,
  type ClientReviewRequestType,
  type ProjectDocument,
  type ProjectRole,
  type VideoDocument,
  type VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import { makeAsset } from "@/test/helpers/db";

/** Fixtures for the Phase 2 workflow integration tests. */

export interface TestActor {
  userId: string;
  roles: ProjectRole[];
}

export async function addProjectMember(
  project: ProjectDocument,
  roles: ProjectRole[],
  userId = new ObjectId().toHexString(),
): Promise<TestActor> {
  const members = await projectMembersCollection();
  const now = new Date();

  await members.insertOne({
    _id: new ObjectId(),
    workspaceId: project.workspaceId,
    projectId: project._id,
    userId,
    roles,
    status: "active",
    invitedBy: "seed",
    createdAt: now,
    updatedAt: now,
  });

  return { userId, roles };
}

export async function setWorkspaceRole(
  workspaceId: ObjectId,
  userId: string,
  role: "workspace_owner" | "workspace_admin" | "workspace_member",
): Promise<void> {
  const members = await workspaceMembersCollection();
  const now = new Date();
  await members.updateOne(
    { workspaceId, userId },
    {
      $set: { role, updatedAt: now },
      $setOnInsert: { _id: new ObjectId(), workspaceId, userId, createdAt: now },
    },
    { upsert: true },
  );
}

export async function makeVideo(
  project: ProjectDocument,
  options: {
    createdBy: string;
    internalReviewerIds?: string[];
    clientReviewerIds?: string[];
    title?: string;
  },
): Promise<VideoDocument> {
  const videos = await videosCollection();
  const now = new Date();

  const document: VideoDocument = {
    _id: new ObjectId(),
    workspaceId: project.workspaceId,
    projectId: project._id,
    title: options.title ?? "Test Video",
    description: "",
    lifecycleStatus: "active",
    tagIds: [],
    internalReviewerIds: options.internalReviewerIds ?? [],
    clientReviewerIds: options.clientReviewerIds ?? [],
    currentAssetId: null,
    approvedAssetId: null,
    latestVersionNumber: 0,
    createdBy: options.createdBy,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    deletedAt: null,
  };

  await videos.insertOne(document);
  return document;
}

/** Creates a ready asset already wired up as version N of a video. */
export async function makeVersion(
  project: ProjectDocument,
  video: VideoDocument,
  options: {
    uploadedBy: string;
    versionNumber?: number;
    workflowStatus?: VideoVersionWorkflowStatus;
    basedOnAssetId?: ObjectId | null;
    requestedClientReviewType?: ClientReviewRequestType | null;
  },
): Promise<AssetVersionDocument> {
  const asset = await makeAsset(project, options.uploadedBy);
  const assets = await assetsCollection();
  const videos = await videosCollection();

  const versionNumber = options.versionNumber ?? video.latestVersionNumber + 1;

  const versionFields = {
    videoId: video._id,
    versionNumber,
    basedOnAssetId: options.basedOnAssetId ?? null,
    changeSummary: versionNumber === 1 ? "First cut" : `Revision ${versionNumber}`,
    workflowStatus: options.workflowStatus ?? ("draft" as const),
    workflowRevision: 0,
    internalSubmittedAt: null,
    internalApprovedAt: null,
    internalApprovedBy: null,
    clientSubmittedAt: null,
    clientApprovedAt: null,
    clientApprovedBy: null,
    activeClientReviewRequestId: null,
    requestedClientReviewType: options.requestedClientReviewType ?? null,
  };

  await assets.updateOne({ _id: asset._id }, { $set: versionFields });
  await videos.updateOne(
    { _id: video._id },
    { $set: { currentAssetId: asset._id, latestVersionNumber: versionNumber } },
  );

  return { ...asset, ...versionFields } as AssetVersionDocument;
}

export async function reloadVersion(assetId: ObjectId): Promise<AssetVersionDocument> {
  const assets = await assetsCollection();
  const asset = await assets.findOne({ _id: assetId });
  if (!asset) throw new Error("Version disappeared");
  return asset as AssetVersionDocument;
}

export async function reloadVideo(videoId: ObjectId): Promise<VideoDocument> {
  const videos = await videosCollection();
  const video = await videos.findOne({ _id: videoId });
  if (!video) throw new Error("Video disappeared");
  return video;
}
