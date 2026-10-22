import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  countComments,
  countShareLinks,
  ensureTestDatabase,
  makeAsset,
  makeProject,
  makeOwner,
  type TestOwner,
} from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  authUsersCollection,
  commentsCollection,
  projectMembersCollection,
  projectsCollection,
  shareLinksCollection,
} from "@/server/db/collections";
import {
  createProject,
  deleteProjectCascade,
  listProjects,
  updateProject,
} from "@/server/projects/project-service";
import { hashShareToken } from "@/server/share/share-service";

/** Integration tests: these run against a real MongoDB (frame_review_test). */

/**
 * Every project in the test database.
 *
 * `listProjects` takes the scope as an argument rather than inferring a tenant,
 * so a test that wants to see what it just made has to say so.
 */
async function allProjectIds(): Promise<ObjectId[]> {
  const projects = await projectsCollection();
  return (await projects.find({}, { projection: { _id: 1 } }).toArray()).map((row) => row._id);
}

/** An account that administers the installation, and belongs to no project. */
async function makeAdministrator(): Promise<string> {
  const id = new ObjectId();
  const users = await authUsersCollection();
  await users.insertOne({
    _id: id,
    name: "Admin",
    username: `admin-${id.toHexString().slice(-6)}`,
    email: `${id.toHexString()}@login.invalid`,
    emailVerified: true,
    isAdmin: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as never);
  return id.toHexString();
}

describe("project service", () => {
  let owner: TestOwner;
  let otherOwner: TestOwner;

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    owner = await makeOwner();
    otherOwner = await makeOwner();
  });

  it("creates a project and reads it back", async () => {
    const created = await createProject({
      name: "Summer campaign",
      description: "Cut 3",
      accent: "blue",
      createdBy: owner.userId,
    });

    expect(created.name).toBe("Summer campaign");
    expect(created.status).toBe("active");
    expect(created.assetCount).toBe(0);
    // The DTO must never leak an ObjectId.
    expect(typeof created.id).toBe("string");
    expect(created.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const page = await listProjects({
      visibleProjectIds: await allProjectIds(),
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].id).toBe(created.id);
  });

  it("lists only the projects it was given, and never anyone else's", async () => {
    const mineDoc = await createProject({
      name: "Mine",
      description: "",
      accent: "violet",
      createdBy: owner.userId,
    });
    const theirsDoc = await createProject({
      name: "Theirs",
      description: "",
      accent: "violet",
      createdBy: otherOwner.userId,
    });

    // The scope is the argument, not a tenant the service infers. That is the
    // whole of the isolation now that there is no workspace to belong to.
    const mine = await listProjects({
      visibleProjectIds: [ObjectId.createFromHexString(mineDoc.id)],
    });
    expect(mine.items.map((project) => project.name)).toEqual(["Mine"]);

    const theirs = await listProjects({
      visibleProjectIds: [ObjectId.createFromHexString(theirsDoc.id)],
    });
    expect(theirs.items.map((project) => project.name)).toEqual(["Theirs"]);
  });

  it("renames and archives a project", async () => {
    const project = await createProject({
      name: "Draft",
      description: "",
      accent: "violet",
      createdBy: owner.userId,
    });
    const id = ObjectId.createFromHexString(project.id);

    const renamed = await updateProject(id, { name: "Final" }, owner.userId);
    expect(renamed.name).toBe("Final");

    const archived = await updateProject(id, { status: "archived" }, owner.userId);
    expect(archived.status).toBe("archived");
    expect(archived.archivedAt).not.toBeNull();

    // Archived projects drop out of the active filter but are still listed.
    const active = await listProjects({
      visibleProjectIds: [id],
      status: "active",
    });
    expect(active.items).toHaveLength(0);

    const archivedList = await listProjects({
      visibleProjectIds: [id],
      status: "archived",
    });
    expect(archivedList.items).toHaveLength(1);

    const restored = await updateProject(id, { status: "active" }, owner.userId);
    expect(restored.status).toBe("active");
    expect(restored.archivedAt).toBeNull();
  });

  it("sorts by name and by update time", async () => {
    for (const name of ["Bravo", "Alpha", "Charlie"]) {
      await createProject({
        name,
        description: "",
        accent: "violet",
        createdBy: owner.userId,
      });
    }

    const byName = await listProjects({
      visibleProjectIds: await allProjectIds(),
      sort: "name-asc",
    });
    expect(byName.items.map((project) => project.name)).toEqual(["Alpha", "Bravo", "Charlie"]);

    const byNameDesc = await listProjects({
      visibleProjectIds: await allProjectIds(),
      sort: "name-desc",
    });
    expect(byNameDesc.items.map((project) => project.name)).toEqual(["Charlie", "Bravo", "Alpha"]);
  });

  it("counts assets per project", async () => {
    const project = await makeProject(owner.userId);
    await makeAsset(project, owner.userId);
    await makeAsset(project, owner.userId);
    await makeAsset(project, owner.userId, { status: "deleted" });

    const page = await listProjects({
      visibleProjectIds: await allProjectIds(),
    });
    // Deleted assets are not counted.
    expect(page.items[0].assetCount).toBe(2);
  });

  it("cascades a hard delete across assets, comments and share links", async () => {
    const project = await makeProject(owner.userId);
    const asset = await makeAsset(project, owner.userId);

    const comments = await commentsCollection();
    await comments.insertOne({
      _id: new ObjectId(),
      projectId: project._id,
      assetId: asset._id,
      author: { type: "user", userId: owner.userId },
      body: "Nice",
      timeMs: 1000,
      visibility: "project",
      audience: "internal",
      status: "open",
      annotation: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      editedAt: null,
      resolvedAt: null,
      resolvedBy: null,
    });

    const links = await shareLinksCollection();
    await links.insertOne({
      _id: new ObjectId(),
      projectId: project._id,
      assetId: asset._id,
      createdBy: owner.userId,
      tokenHash: hashShareToken("t"),
      permission: "view",
      expiresAt: null,
      revokedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    expect(await countComments(asset._id)).toBe(1);
    expect(await countShareLinks(asset._id)).toBe(1);

    await deleteProjectCascade(project, owner.userId);

    const projects = await projectsCollection();
    expect(await projects.countDocuments({ _id: project._id })).toBe(0);
    expect(await countComments(asset._id)).toBe(0);
    expect(await countShareLinks(asset._id)).toBe(0);
  });

  it("pages through the whole set with a cursor, without gaps or repeats", async () => {
    const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"];
    for (const name of names) {
      await createProject({
        name,
        description: "",
        accent: "violet",
        createdBy: owner.userId,
      });
    }

    const seen: string[] = [];
    let cursor: string | null | undefined;
    let pages = 0;

    do {
      const page = await listProjects({
        visibleProjectIds: await allProjectIds(),
        sort: "name-asc",
        limit: 2,
        cursor: cursor ?? undefined,
      });
      seen.push(...page.items.map((project) => project.name));
      cursor = page.nextCursor;
      pages += 1;
      expect(pages).toBeLessThan(10);
    } while (cursor);

    expect(seen).toEqual(names);
    expect(new Set(seen).size).toBe(names.length);
  });

  it("pages correctly when sorted by update time", async () => {
    for (const name of ["One", "Two", "Three"]) {
      await createProject({
        name,
        description: "",
        accent: "violet",
        createdBy: owner.userId,
      });
    }

    const first = await listProjects({
      visibleProjectIds: await allProjectIds(),
      sort: "updated-desc",
      limit: 2,
    });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();

    const second = await listProjects({
      visibleProjectIds: await allProjectIds(),
      sort: "updated-desc",
      limit: 2,
      cursor: first.nextCursor!,
    });

    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();

    const ids = [...first.items, ...second.items].map((project) => project.id);
    expect(new Set(ids).size).toBe(3);
  });

  it("ignores a malformed cursor rather than failing", async () => {
    await createProject({
      name: "Only",
      description: "",
      accent: "violet",
      createdBy: owner.userId,
    });

    const page = await listProjects({
      visibleProjectIds: await allProjectIds(),
      cursor: "not-a-real-cursor",
    });
    expect(page.items).toHaveLength(1);
  });

  it("returns no cursor when everything fits on one page", async () => {
    await createProject({
      name: "Solo",
      description: "",
      accent: "violet",
      createdBy: owner.userId,
    });

    const page = await listProjects({
      visibleProjectIds: await allProjectIds(),
      limit: 50,
    });
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBeNull();
  });
  /* --- Membership and visibility ----------------------------------------- */

  it("makes whoever created a project its admin", async () => {
    // Otherwise the project has no members at all: workspace admins reach it by
    // bypassing membership, and everyone else gets a 404 on a project they can
    // see listed.
    const created = await createProject({
      name: "Owned",
      description: "",
      accent: "violet",
      createdBy: owner.userId,
    });

    const members = await projectMembersCollection();
    const membership = await members.findOne({
      projectId: ObjectId.createFromHexString(created.id),
      userId: owner.userId,
    });

    expect(membership).not.toBeNull();
    expect(membership?.roles).toEqual(["project_admin"]);
    expect(membership?.status).toBe("active");
  });

  it("lists only the projects the viewer may open", async () => {
    const mine = await createProject({
      name: "Mine",
      description: "",
      accent: "violet",
      createdBy: owner.userId,
    });
    await createProject({
      name: "Somebody else's",
      description: "",
      accent: "blue",
      createdBy: "another-user",
    });

    const page = await listProjects({
      visibleProjectIds: [ObjectId.createFromHexString(mine.id)],
    });

    expect(page.items.map((project) => project.name)).toEqual(["Mine"]);
  });

  it("returns nothing when the viewer belongs to no project in the workspace", async () => {
    await createProject({
      name: "Not for them",
      description: "",
      accent: "violet",
      createdBy: owner.userId,
    });

    const page = await listProjects({
      visibleProjectIds: [],
    });

    expect(page.items).toEqual([]);
    expect(page.nextCursor).toBeNull();
  });

  it("still shows everything to a workspace admin", async () => {
    await createProject({
      name: "One",
      description: "",
      accent: "violet",
      createdBy: owner.userId,
    });
    await createProject({
      name: "Two",
      description: "",
      accent: "blue",
      createdBy: "another-user",
    });

    const page = await listProjects({
      visibleProjectIds: await allProjectIds(),
    });

    expect(page.items).toHaveLength(2);
  });

  it("lets an administrator of the installation rename and delete every project", async () => {
    // Member or not. The projects page drew no menu on a project they had not
    // been added to, though every route behind that menu would have said yes
    // (D147).
    const administrator = await makeAdministrator();
    const project = await createProject({
      name: "Theirs",
      description: "",
      accent: "violet",
      createdBy: owner.userId,
    });
    const maker = new ObjectId().toHexString();
    const members = await projectMembersCollection();
    await members.insertOne({
      _id: new ObjectId(),
      projectId: ObjectId.createFromHexString(project.id),
      userId: maker,
      roles: ["content_creator"],
      status: "active",
      invitedBy: owner.userId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const visibleProjectIds = await allProjectIds();

    const seen = async (viewerId: string) =>
      (await listProjects({ visibleProjectIds, viewerId })).items.map((item) => ({
        canEdit: item.canEdit,
        canDelete: item.canDelete,
      }));

    expect(await seen(administrator)).toEqual([{ canEdit: true, canDelete: true }]);
    // Whoever runs it, as before; and somebody who only makes things in it may
    // still do neither.
    expect(await seen(owner.userId)).toEqual([{ canEdit: true, canDelete: true }]);
    expect(await seen(maker)).toEqual([{ canEdit: false, canDelete: false }]);
  });

  /**
   * The same alphabet the asset board uses.
   *
   * Two screens sorting names by different rules is the kind of difference
   * nobody reports and everybody notices: a project called `Ánh sáng` at the
   * bottom of one list and in among the As on the other. Mongo's default is
   * byte order, which is neither.
   */
  it("orders projects by the Vietnamese alphabet, not by byte value", async () => {
    for (const name of ["Zebra", "apple", "Ánh", "IMG_7402", "đá", "Bình", "Ăn"]) {
      await createProject({ name, description: "", accent: "blue", createdBy: owner.userId });
    }

    const page = await listProjects({
      visibleProjectIds: await allProjectIds(),
      sort: "name-asc",
      limit: 50,
    });

    expect(page.items.map((project) => project.name)).toEqual([
      "Ánh",
      "apple",
      "Ăn",
      "Bình",
      "đá",
      "IMG_7402",
      "Zebra",
    ]);
  });
});
