import { ObjectId } from "mongodb";
import {
  PHASE2_COLLECTION_NAMES,
  assetsCollection,
  commentsCollection,
  projectMembersCollection,
  projectsCollection,
  shareLinksCollection,
  uploadSessionsCollection,
  type AssetDocument,
  type ProjectDocument,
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

/**
 * Everything a test could have written.
 *
 * Read from the name map rather than listed here: this was a hand-kept list,
 * and it had fallen two collections behind — `ratings` and `worker_heartbeats`
 * survived every reset, so one suite's rows were another suite's starting
 * state. That failure looks like a flaky test, not like a missing line here.
 */
const OWN_COLLECTIONS = [
  "projects",
  "assets",
  "comments",
  "share_links",
  "upload_sessions",
  ...Object.values(PHASE2_COLLECTION_NAMES),
];

export async function clearTestDatabase(): Promise<void> {
  const db = await getDb();
  await Promise.all(
    [
      // Better Auth's own, because a test that creates accounts leaves them
      // behind otherwise and the next one collides on the email address.
      "user",
      "account",
      "session",
      ...OWN_COLLECTIONS,
    ].map((name) => db.collection(name).deleteMany({})),
  );
}

export interface TestOwner {
  userId: string;
}

/**
 * Somebody to own the projects a test makes.
 *
 * This used to build a workspace and enrol the user in it, because a project
 * could not exist outside one. A project is the top of the tree now, so all a
 * test needs is a person.
 */
export async function makeOwner(): Promise<TestOwner> {
  return { userId: new ObjectId().toHexString() };
}

/**
 * A project, with its creator already administering it.
 *
 * The membership row is not optional decoration: it is the only thing that
 * grants access now, so a project made without one is a project nobody — the
 * creator included — can open.
 */
export async function makeProject(
  createdBy: string,
  name = "Test Project",
): Promise<ProjectDocument> {
  const projects = await projectsCollection();
  const now = new Date();
  const document: ProjectDocument = {
    _id: new ObjectId(),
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

  const members = await projectMembersCollection();
  await members.insertOne({
    _id: new ObjectId(),
    projectId: document._id,
    userId: createdBy,
    roles: ["project_admin"],
    status: "active",
    invitedBy: createdBy,
    createdAt: now,
    updatedAt: now,
  });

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
