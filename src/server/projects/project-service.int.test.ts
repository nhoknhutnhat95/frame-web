import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  countComments,
  countShareLinks,
  ensureTestDatabase,
  makeAsset,
  makeProject,
  makeWorkspace,
  type TestWorkspace,
} from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import {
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

describe("project service", () => {
  let workspace: TestWorkspace;
  let otherWorkspace: TestWorkspace;

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    workspace = await makeWorkspace("owner", "a");
    otherWorkspace = await makeWorkspace("owner", "b");
  });

  it("creates a project and reads it back", async () => {
    const created = await createProject({
      workspaceId: workspace.workspaceId,
      name: "Summer campaign",
      description: "Cut 3",
      accent: "blue",
      createdBy: workspace.userId,
    });

    expect(created.name).toBe("Summer campaign");
    expect(created.status).toBe("active");
    expect(created.assetCount).toBe(0);
    // The DTO must never leak an ObjectId.
    expect(typeof created.id).toBe("string");
    expect(created.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const page = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].id).toBe(created.id);
  });

  it("scopes listing to a single workspace", async () => {
    await createProject({
      workspaceId: workspace.workspaceId,
      name: "Mine",
      description: "",
      accent: "violet",
      createdBy: workspace.userId,
    });
    await createProject({
      workspaceId: otherWorkspace.workspaceId,
      name: "Theirs",
      description: "",
      accent: "violet",
      createdBy: otherWorkspace.userId,
    });

    const mine = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
    });
    expect(mine.items.map((project) => project.name)).toEqual(["Mine"]);

    const theirs = await listProjects({
      workspaceId: otherWorkspace.workspaceId,
      visibleProjectIds: "all",
    });
    expect(theirs.items.map((project) => project.name)).toEqual(["Theirs"]);
  });

  it("renames and archives a project", async () => {
    const project = await createProject({
      workspaceId: workspace.workspaceId,
      name: "Draft",
      description: "",
      accent: "violet",
      createdBy: workspace.userId,
    });
    const id = ObjectId.createFromHexString(project.id);

    const renamed = await updateProject(id, { name: "Final" }, workspace.userId);
    expect(renamed.name).toBe("Final");

    const archived = await updateProject(id, { status: "archived" }, workspace.userId);
    expect(archived.status).toBe("archived");
    expect(archived.archivedAt).not.toBeNull();

    // Archived projects drop out of the active filter but are still listed.
    const active = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
      status: "active",
    });
    expect(active.items).toHaveLength(0);

    const archivedList = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
      status: "archived",
    });
    expect(archivedList.items).toHaveLength(1);

    const restored = await updateProject(id, { status: "active" }, workspace.userId);
    expect(restored.status).toBe("active");
    expect(restored.archivedAt).toBeNull();
  });

  it("sorts by name and by update time", async () => {
    for (const name of ["Bravo", "Alpha", "Charlie"]) {
      await createProject({
        workspaceId: workspace.workspaceId,
        name,
        description: "",
        accent: "violet",
        createdBy: workspace.userId,
      });
    }

    const byName = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
      sort: "name-asc",
    });
    expect(byName.items.map((project) => project.name)).toEqual(["Alpha", "Bravo", "Charlie"]);

    const byNameDesc = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
      sort: "name-desc",
    });
    expect(byNameDesc.items.map((project) => project.name)).toEqual(["Charlie", "Bravo", "Alpha"]);
  });

  it("counts assets per project", async () => {
    const project = await makeProject(workspace.workspaceId, workspace.userId);
    await makeAsset(project, workspace.userId);
    await makeAsset(project, workspace.userId);
    await makeAsset(project, workspace.userId, { status: "deleted" });

    const page = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
    });
    // Deleted assets are not counted.
    expect(page.items[0].assetCount).toBe(2);
  });

  it("cascades a hard delete across assets, comments and share links", async () => {
    const project = await makeProject(workspace.workspaceId, workspace.userId);
    const asset = await makeAsset(project, workspace.userId);

    const comments = await commentsCollection();
    await comments.insertOne({
      _id: new ObjectId(),
      workspaceId: workspace.workspaceId,
      projectId: project._id,
      assetId: asset._id,
      author: { type: "user", userId: workspace.userId },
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
      workspaceId: workspace.workspaceId,
      projectId: project._id,
      assetId: asset._id,
      createdBy: workspace.userId,
      tokenHash: hashShareToken("t"),
      permission: "view",
      expiresAt: null,
      revokedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    expect(await countComments(asset._id)).toBe(1);
    expect(await countShareLinks(asset._id)).toBe(1);

    await deleteProjectCascade(project, workspace.userId);

    const projects = await projectsCollection();
    expect(await projects.countDocuments({ _id: project._id })).toBe(0);
    expect(await countComments(asset._id)).toBe(0);
    expect(await countShareLinks(asset._id)).toBe(0);
  });

  it("pages through the whole set with a cursor, without gaps or repeats", async () => {
    const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"];
    for (const name of names) {
      await createProject({
        workspaceId: workspace.workspaceId,
        name,
        description: "",
        accent: "violet",
        createdBy: workspace.userId,
      });
    }

    const seen: string[] = [];
    let cursor: string | null | undefined;
    let pages = 0;

    do {
      const page = await listProjects({
        workspaceId: workspace.workspaceId,
        visibleProjectIds: "all",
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
        workspaceId: workspace.workspaceId,
        name,
        description: "",
        accent: "violet",
        createdBy: workspace.userId,
      });
    }

    const first = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
      sort: "updated-desc",
      limit: 2,
    });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();

    const second = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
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
      workspaceId: workspace.workspaceId,
      name: "Only",
      description: "",
      accent: "violet",
      createdBy: workspace.userId,
    });

    const page = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
      cursor: "not-a-real-cursor",
    });
    expect(page.items).toHaveLength(1);
  });

  it("returns no cursor when everything fits on one page", async () => {
    await createProject({
      workspaceId: workspace.workspaceId,
      name: "Solo",
      description: "",
      accent: "violet",
      createdBy: workspace.userId,
    });

    const page = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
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
      workspaceId: workspace.workspaceId,
      name: "Owned",
      description: "",
      accent: "violet",
      createdBy: workspace.userId,
    });

    const members = await projectMembersCollection();
    const membership = await members.findOne({
      projectId: ObjectId.createFromHexString(created.id),
      userId: workspace.userId,
    });

    expect(membership).not.toBeNull();
    expect(membership?.roles).toEqual(["project_admin"]);
    expect(membership?.status).toBe("active");
  });

  it("lists only the projects the viewer may open", async () => {
    const mine = await createProject({
      workspaceId: workspace.workspaceId,
      name: "Mine",
      description: "",
      accent: "violet",
      createdBy: workspace.userId,
    });
    await createProject({
      workspaceId: workspace.workspaceId,
      name: "Somebody else's",
      description: "",
      accent: "blue",
      createdBy: "another-user",
    });

    const page = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: [ObjectId.createFromHexString(mine.id)],
    });

    expect(page.items.map((project) => project.name)).toEqual(["Mine"]);
  });

  it("returns nothing when the viewer belongs to no project in the workspace", async () => {
    await createProject({
      workspaceId: workspace.workspaceId,
      name: "Not for them",
      description: "",
      accent: "violet",
      createdBy: workspace.userId,
    });

    const page = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: [],
    });

    expect(page.items).toEqual([]);
    expect(page.nextCursor).toBeNull();
  });

  it("still shows everything to a workspace admin", async () => {
    await createProject({
      workspaceId: workspace.workspaceId,
      name: "One",
      description: "",
      accent: "violet",
      createdBy: workspace.userId,
    });
    await createProject({
      workspaceId: workspace.workspaceId,
      name: "Two",
      description: "",
      accent: "blue",
      createdBy: "another-user",
    });

    const page = await listProjects({
      workspaceId: workspace.workspaceId,
      visibleProjectIds: "all",
    });

    expect(page.items).toHaveLength(2);
  });
});
