import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import { clearTestDatabase, ensureTestDatabase } from "@/test/helpers/db";
import { closeMongoClient, getDb } from "@/server/db/mongodb";
import { dropWorkspaces } from "@/server/migrations/drop-workspaces";

/**
 * Taking the workspace layer out of a database that has one.
 *
 * The property that matters is the first step: a workspace administrator could
 * open every project in their workspace without appearing in `project_members`,
 * so a migration that simply deleted the layer would lock them out of work they
 * own. Nothing is deleted until that access is written down.
 */
describe("dropping the workspace layer", () => {
  const workspaceId = new ObjectId();
  const otherWorkspaceId = new ObjectId();
  const projectId = new ObjectId();
  const otherProjectId = new ObjectId();

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    const db = await getDb();
    const now = new Date();

    await db.collection("workspaces").insertOne({
      _id: workspaceId,
      name: "Studio",
      slug: "studio",
      ownerId: "admin-user",
      createdAt: now,
      updatedAt: now,
    });

    await db.collection("workspace_members").insertMany([
      {
        _id: new ObjectId(),
        workspaceId,
        userId: "admin-user",
        role: "workspace_admin",
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: new ObjectId(),
        workspaceId,
        userId: "plain-user",
        role: "workspace_member",
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: new ObjectId(),
        workspaceId: otherWorkspaceId,
        userId: "stranger",
        role: "workspace_owner",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.collection("projects").insertMany([
      {
        _id: projectId,
        workspaceId,
        name: "Campaign",
        status: "active",
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: otherProjectId,
        workspaceId: otherWorkspaceId,
        name: "Elsewhere",
        status: "active",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.collection("project_members").insertOne({
      _id: new ObjectId(),
      workspaceId,
      projectId,
      userId: "plain-user",
      roles: ["content_creator"],
      status: "active",
      invitedBy: "admin-user",
      createdAt: now,
      updatedAt: now,
    });

    await db.collection("videos").insertOne({
      _id: new ObjectId(),
      workspaceId,
      projectId,
      title: "A cut",
      createdAt: now,
      updatedAt: now,
    });
  });

  it("writes an administrator's implicit access down as real membership", async () => {
    const report = await dropWorkspaces();
    const db = await getDb();

    const admin = await db
      .collection("project_members")
      .findOne({ projectId, userId: "admin-user" });

    expect(admin).not.toBeNull();
    expect(admin!.roles).toEqual(["project_admin"]);

    // Two: this admin on their project, and the other workspace's owner on
    // theirs. Each administrator keeps what they already held, and nothing more.
    expect(report.adminsMaterialised).toBe(2);
    const stranger = await db
      .collection("project_members")
      .findOne({ projectId: otherProjectId, userId: "stranger" });
    expect(stranger!.roles).toEqual(["project_admin"]);
  });

  it("does not give an administrator a project from somebody else's workspace", async () => {
    await dropWorkspaces();
    const db = await getDb();

    // "stranger" owns the other workspace; the two must not bleed into each
    // other on the way out, or the migration would hand out access nobody had.
    expect(
      await db.collection("project_members").findOne({ projectId, userId: "stranger" }),
    ).toBeNull();
    expect(
      await db
        .collection("project_members")
        .findOne({ projectId: otherProjectId, userId: "admin-user" }),
    ).toBeNull();
  });

  it("leaves an existing membership exactly as it was", async () => {
    await dropWorkspaces();
    const db = await getDb();

    const plain = await db
      .collection("project_members")
      .findOne({ projectId, userId: "plain-user" });

    // Not promoted, not duplicated: a member is a member.
    expect(plain!.roles).toEqual(["content_creator"]);
    expect(
      await db.collection("project_members").countDocuments({ projectId, userId: "plain-user" }),
    ).toBe(1);
  });

  it("removes the field everywhere and drops the collections", async () => {
    const report = await dropWorkspaces();
    const db = await getDb();

    for (const name of ["projects", "videos", "project_members"]) {
      expect(await db.collection(name).countDocuments({ workspaceId: { $exists: true } })).toBe(0);
    }

    const names = (await db.listCollections().toArray()).map((entry) => entry.name);
    expect(names).not.toContain("workspaces");
    expect(names).not.toContain("workspace_members");
    expect(report.collectionsDropped).toContain("workspaces");
  });

  it("moves every key an asset holds, renditions included", async () => {
    const db = await getDb();
    const assetId = new ObjectId();
    const dir = `workspaces/${workspaceId.toHexString()}/projects/${projectId.toHexString()}/assets/${assetId.toHexString()}`;

    await db.collection("assets").insertOne({
      _id: assetId,
      workspaceId,
      projectId,
      storageKey: `${dir}/original.mp4`,
      posterKey: `${dir}/poster.jpg`,
      // Renditions were the ones left behind: they are named by height, so a
      // migration that moved a fixed list of files never touched them.
      renditions: [
        { height: 720, width: 1280, byteSize: 1, storageKey: `${dir}/rendition-720.mp4` },
        { height: 480, width: 854, byteSize: 1, storageKey: `${dir}/rendition-480.mp4` },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await dropWorkspaces();

    const moved = await db.collection("assets").findOne({ _id: assetId });
    const expected = `projects/${projectId.toHexString()}/assets/${assetId.toHexString()}`;

    expect(moved!.storageKey).toBe(`${expected}/original.mp4`);
    expect(moved!.posterKey).toBe(`${expected}/poster.jpg`);
    expect(moved!.renditions.map((r: { storageKey: string }) => r.storageKey)).toEqual([
      `${expected}/rendition-720.mp4`,
      `${expected}/rendition-480.mp4`,
    ]);
  });

  it("can be run twice", async () => {
    await dropWorkspaces();
    const second = await dropWorkspaces();

    // Everything is already done, so the second pass changes nothing rather
    // than failing on the collections that are no longer there.
    expect(second.adminsMaterialised).toBe(0);
    expect(second.collectionsDropped).toEqual([]);
  });
});
