import { ObjectId } from "mongodb";
import {
  assetsCollection,
  commentsCollection,
  projectsCollection,
  shareLinksCollection,
  uploadSessionsCollection,
  workspaceMembersCollection,
  workspacesCollection,
  type AssetDocument,
  type ProjectDocument,
  type WorkspaceRole,
} from "@/server/db/collections";
import { getDb } from "@/server/db/mongodb";
import { createIndexes } from "@/server/db/indexes";

/**
 * Fixtures for integration tests.
 *
 * These write to the real database named by MONGODB_DB (a throwaway
 * `frame_review_test` by default) and clean up after themselves.
 */

let indexesReady = false;

export async function ensureTestDatabase(): Promise<void> {
  if (indexesReady) return;
  await createIndexes();
  indexesReady = true;
}

export async function clearTestDatabase(): Promise<void> {
  const db = await getDb();
  await Promise.all(
    [
      "workspaces",
      "workspace_members",
      "projects",
      "assets",
      "comments",
      "share_links",
      "upload_sessions",
      "project_members",
      "project_invitations",
      "videos",
      "review_requests",
      "review_decisions",
      "feedback_resolutions",
      "tags",
      "activity_logs",
      "notifications",
      "notification_preferences",
      "folders",
    ].map((name) => db.collection(name).deleteMany({})),
  );
}

export interface TestWorkspace {
  workspaceId: ObjectId;
  userId: string;
  slug: string;
}

export async function makeWorkspace(
  role: WorkspaceRole = "owner",
  suffix = new ObjectId().toHexString().slice(-6),
): Promise<TestWorkspace> {
  const workspaces = await workspacesCollection();
  const members = await workspaceMembersCollection();
  const now = new Date();

  const workspaceId = new ObjectId();
  const userId = new ObjectId().toHexString();
  const slug = `test-${suffix}`;

  await workspaces.insertOne({
    _id: workspaceId,
    name: `Test ${suffix}`,
    slug,
    ownerId: userId,
    createdAt: now,
    updatedAt: now,
  });

  await members.insertOne({
    _id: new ObjectId(),
    workspaceId,
    userId,
    role,
    createdAt: now,
    updatedAt: now,
  });

  return { workspaceId, userId, slug };
}

export async function makeProject(
  workspaceId: ObjectId,
  createdBy: string,
  name = "Test Project",
): Promise<ProjectDocument> {
  const projects = await projectsCollection();
  const now = new Date();
  const document: ProjectDocument = {
    _id: new ObjectId(),
    workspaceId,
    name,
    description: "",
    status: "active",
    accent: "violet",
    coverAssetId: null,
    createdBy,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
  };
  await projects.insertOne(document);
  return document;
}

export async function makeAsset(
  project: ProjectDocument,
  uploadedBy: string,
  overrides: Partial<AssetDocument> = {},
): Promise<AssetDocument> {
  const assets = await assetsCollection();
  const now = new Date();
  const document: AssetDocument = {
    _id: new ObjectId(),
    workspaceId: project.workspaceId,
    projectId: project._id,
    uploadedBy,
    displayName: "clip.mp4",
    originalName: "clip.mp4",
    safeExtension: "mp4",
    mimeType: "video/mp4",
    byteSize: 1024,
    sha256: "a".repeat(64),
    storageKey: null,
    posterKey: null,
    status: "ready",
    errorCode: null,
    errorMessage: null,
    durationMs: 10_000,
    width: 1920,
    height: 1080,
    fps: 30,
    isVariableFrameRate: false,
    videoCodec: "h264",
    audioCodec: "aac",
    hasAudio: true,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
  await assets.insertOne(document);
  return document;
}

export async function countComments(assetId: ObjectId): Promise<number> {
  const comments = await commentsCollection();
  return comments.countDocuments({ assetId });
}

export async function countShareLinks(assetId: ObjectId): Promise<number> {
  const links = await shareLinksCollection();
  return links.countDocuments({ assetId });
}

export async function countUploadSessions(projectId: ObjectId): Promise<number> {
  const sessions = await uploadSessionsCollection();
  return sessions.countDocuments({ projectId });
}
