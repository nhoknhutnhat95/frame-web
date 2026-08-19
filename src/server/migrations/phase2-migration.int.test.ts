import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import { clearTestDatabase, ensureTestDatabase } from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  assetsCollection,
  commentsCollection,
  projectMembersCollection,
  projectsCollection,
  shareLinksCollection,
  videosCollection,
  workspaceMembersCollection,
  workspacesCollection,
  type AssetVersionDocument,
} from "@/server/db/collections";
import { reconcilePhase2, runPhase2Migration } from "@/server/migrations/phase2-migration";

/**
 * The MVP → Phase 2 migration, against a database written in the MVP shape.
 *
 * Two properties matter more than the counts: nothing that existed before is
 * altered — storage keys, comment bodies and share tokens are the user's data,
 * not the migration's — and running it twice does nothing the second time.
 */

const WORKSPACE = new ObjectId();
const PROJECT = new ObjectId();
const OWNER = new ObjectId().toHexString();
const EDITOR = new ObjectId().toHexString();
const VIEWER = new ObjectId().toHexString();

const STORAGE_KEY = "workspaces/w/projects/p/assets/a/source.mp4";
const TOKEN_HASH = "a".repeat(64);

/** Writes a database exactly as the MVP left it: no videos, no audience. */
async function seedMvpDatabase(): Promise<ObjectId[]> {
  const now = new Date();

  const workspaces = await workspacesCollection();
  await workspaces.insertOne({
    _id: WORKSPACE,
    name: "Legacy",
    slug: "legacy",
    createdBy: OWNER,
    createdAt: now,
    updatedAt: now,
  } as never);

  const members = await workspaceMembersCollection();
  await members.insertMany([
    {
      _id: new ObjectId(),
      workspaceId: WORKSPACE,
      userId: OWNER,
      role: "owner",
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: new ObjectId(),
      workspaceId: WORKSPACE,
      userId: EDITOR,
      role: "editor",
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: new ObjectId(),
      workspaceId: WORKSPACE,
      userId: VIEWER,
      role: "viewer",
      createdAt: now,
      updatedAt: now,
    },
  ] as never);

  const projects = await projectsCollection();
  await projects.insertOne({
    _id: PROJECT,
    workspaceId: WORKSPACE,
    name: "Legacy Project",
    description: "",
    status: "active",
    accent: "violet",
    coverAssetId: null,
    createdBy: OWNER,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
  } as never);

  const assetIds = [new ObjectId(), new ObjectId()];
  const assets = await assetsCollection();
  await assets.insertMany(
    assetIds.map((_id, index) => ({
      _id,
      workspaceId: WORKSPACE,
      projectId: PROJECT,
      uploadedBy: EDITOR,
      displayName: `legacy-${index + 1}.mp4`,
      originalName: `legacy-${index + 1}.mp4`,
      safeExtension: "mp4",
      mimeType: "video/mp4",
      byteSize: 1024,
      sha256: null,
      storageKey: STORAGE_KEY,
      posterKey: "poster.jpg",
      status: "ready",
      errorCode: null,
      errorMessage: null,
      durationMs: 5000,
      width: 1280,
      height: 720,
      fps: 25,
      isVariableFrameRate: false,
      videoCodec: "h264",
      audioCodec: "aac",
      hasAudio: true,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      // No videoId, versionNumber or workflowStatus: this is MVP data.
    })) as never,
  );

  const comments = await commentsCollection();
  await comments.insertMany([
    {
      _id: new ObjectId(),
      workspaceId: WORKSPACE,
      projectId: PROJECT,
      assetId: assetIds[0],
      author: { type: "user", userId: EDITOR },
      body: "Team note",
      timeMs: 1200,
      visibility: "project",
      status: "open",
      annotation: null,
      createdAt: now,
      updatedAt: now,
      editedAt: null,
      resolvedAt: null,
      resolvedBy: null,
      deletedAt: null,
    },
    {
      _id: new ObjectId(),
      workspaceId: WORKSPACE,
      projectId: PROJECT,
      assetId: assetIds[0],
      author: { type: "guest", name: "A Client" },
      body: "Guest note",
      timeMs: 2400,
      visibility: "public",
      status: "open",
      annotation: null,
      createdAt: now,
      updatedAt: now,
      editedAt: null,
      resolvedAt: null,
      resolvedBy: null,
      deletedAt: null,
    },
    // Malformed: neither audience nor a usable visibility flag.
    {
      _id: new ObjectId(),
      workspaceId: WORKSPACE,
      projectId: PROJECT,
      assetId: assetIds[1],
      author: { type: "user", userId: EDITOR },
      body: "Note with no visibility flag",
      timeMs: 0,
      status: "open",
      annotation: null,
      createdAt: now,
      updatedAt: now,
      editedAt: null,
      resolvedAt: null,
      resolvedBy: null,
      deletedAt: null,
    },
  ] as never);

  const shareLinks = await shareLinksCollection();
  await shareLinks.insertOne({
    _id: new ObjectId(),
    workspaceId: WORKSPACE,
    projectId: PROJECT,
    assetId: assetIds[0],
    tokenHash: TOKEN_HASH,
    permission: "comment",
    expiresAt: null,
    revokedAt: null,
    createdBy: OWNER,
    createdAt: now,
    updatedAt: now,
  } as never);

  return assetIds;
}

describe("phase 2 migration", () => {
  let assetIds: ObjectId[];

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    assetIds = await seedMvpDatabase();
  });

  it("writes nothing on a dry run", async () => {
    const report = await runPhase2Migration({ dryRun: true });
    expect(report.videos.created).toBe(2);

    const videos = await videosCollection();
    expect(await videos.countDocuments()).toBe(0);
  });

  it("wraps each MVP asset in a video of its own", async () => {
    await runPhase2Migration({ dryRun: false });

    const videos = await videosCollection();
    const rows = await videos.find().sort({ title: 1 }).toArray();

    expect(rows.map((video) => video.title)).toEqual(["legacy-1.mp4", "legacy-2.mp4"]);
    for (const video of rows) {
      expect(video.currentAssetId).not.toBeNull();
      expect(video.latestVersionNumber).toBe(1);
    }
  });

  it("leaves the media and the share token untouched", async () => {
    await runPhase2Migration({ dryRun: false });

    const assets = await assetsCollection();
    // Read as versions: the migration is what adds those fields.
    const migrated = (await assets.find().toArray()) as unknown as AssetVersionDocument[];
    for (const asset of migrated) {
      expect(asset.storageKey).toBe(STORAGE_KEY);
      expect(asset.posterKey).toBe("poster.jpg");
      expect(asset.status).toBe("ready");
      // And it gained the version fields the workflow needs.
      expect(asset.versionNumber).toBe(1);
      expect(asset.workflowStatus).toBe("draft");
    }

    const shareLinks = await shareLinksCollection();
    const link = await shareLinks.findOne({});
    expect(link?.tokenHash).toBe(TOKEN_HASH);
    expect(link?.revokedAt).toBeNull();
  });

  it("maps comment visibility onto an audience without touching the bodies", async () => {
    await runPhase2Migration({ dryRun: false });

    const comments = await commentsCollection();
    const rows = await comments.find().sort({ timeMs: 1 }).toArray();

    expect(rows.map((comment) => comment.body)).toEqual([
      "Note with no visibility flag",
      "Team note",
      "Guest note",
    ]);
    expect(rows.map((comment) => comment.audience)).toEqual([
      // Unknown visibility from a signed-in author: internal, the safe direction.
      "internal",
      "internal",
      "public",
    ]);
  });

  it("gives a guest comment with no visibility flag the public audience", async () => {
    // A guest could only ever have arrived through a public share link, so this
    // is the one case where the fallback is not a guess.
    const comments = await commentsCollection();
    await comments.updateOne({ body: "Guest note" }, { $unset: { visibility: "" } });

    await runPhase2Migration({ dryRun: false });

    const guest = await comments.findOne({ body: "Guest note" });
    expect(guest?.audience).toBe("public");
  });

  it("reports what it actually backfilled, not what it scanned", async () => {
    const report = await runPhase2Migration({ dryRun: false });
    expect(report.comments.scanned).toBe(3);
    expect(report.comments.backfilled).toBe(3);
    expect(report.comments.withoutVisibility).toBe(1);
  });

  it("maps legacy workspace roles and derives project membership", async () => {
    await runPhase2Migration({ dryRun: false });

    const members = await workspaceMembersCollection();
    const byUser = new Map(
      (await members.find().toArray()).map((member) => [member.userId, member.role]),
    );
    expect(byUser.get(OWNER)).toBe("workspace_owner");
    expect(byUser.get(EDITOR)).toBe("workspace_member");
    expect(byUser.get(VIEWER)).toBe("workspace_member");

    const projectMembers = await projectMembersCollection();
    const rows = await projectMembers.find().toArray();
    const roles = new Map(rows.map((row) => [row.userId, row.roles]));

    expect(roles.get(EDITOR)).toEqual(expect.arrayContaining(["content_creator"]));
    expect(roles.get(VIEWER)).toEqual(["viewer"]);
  });

  it("never makes anyone a client reviewer", async () => {
    // Nothing in MVP data says who is outside the company, so inferring it
    // would be guessing about who may see internal work.
    await runPhase2Migration({ dryRun: false });

    const projectMembers = await projectMembersCollection();
    const rows = await projectMembers.find().toArray();
    expect(rows.some((row) => row.roles.includes("client_reviewer"))).toBe(false);
  });

  it("changes nothing on a second run", async () => {
    await runPhase2Migration({ dryRun: false });

    const videos = await videosCollection();
    const before = await videos.find().sort({ _id: 1 }).toArray();

    const second = await runPhase2Migration({ dryRun: false });
    expect(second.videos.created).toBe(0);
    expect(second.comments.backfilled).toBe(0);
    expect(second.projectMembers.created).toBe(0);
    expect(second.videos.alreadyLinked).toBe(2);

    const after = await videos.find().sort({ _id: 1 }).toArray();
    expect(after).toEqual(before);
  });

  it("leaves the database consistent", async () => {
    await runPhase2Migration({ dryRun: false });

    const report = await reconcilePhase2();
    expect(report.assetsWithoutVideo).toEqual([]);
    expect(report.videosWithoutCurrentAsset).toEqual([]);
    expect(report.duplicateVersionNumbers).toEqual([]);
    expect(report.commentsWithoutAudience).toBe(0);
  });

  it("reports an asset that never got a video", async () => {
    await runPhase2Migration({ dryRun: false });

    // Simulate a half-finished run.
    const assets = await assetsCollection();
    await assets.updateOne({ _id: assetIds[0] }, { $unset: { videoId: "" } });

    const report = await reconcilePhase2();
    expect(report.assetsWithoutVideo).toContain(assetIds[0].toHexString());
  });
});
