import { ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTestDatabase, ensureTestDatabase, makeProject } from "@/test/helpers/db";
import { addProjectMember, makeVersion, makeVideo, nameUser } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import { authUsersCollection, type ProjectDocument } from "@/server/db/collections";
import { requireSession } from "@/server/auth/session";
import {
  listAccessibleProjectIds,
  listClientOnlyProjectIds,
  listProjectIdsWithCapability,
  projectRolesIn,
  projectRolesOf,
  requireProjectContext,
} from "@/server/permissions/permission-service";
import { requireAssetAccess } from "@/server/permissions/access";
import { createProject, listProjects } from "@/server/projects/project-service";

/**
 * What a client's account starts is open to everybody who is not a client
 * (D160): to watch and download, as the project's viewer, with nobody invited.
 * Clients do not see each other's, and the team's own projects stay as closed
 * as they were.
 */

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSession: vi.fn(),
}));

/** An account, by a name, with whatever flags it carries. */
async function account(
  name: string,
  flags: { isClient?: boolean; isAdmin?: boolean } = {},
): Promise<string> {
  const userId = new ObjectId().toHexString();
  await nameUser(userId, name);
  if (Object.keys(flags).length > 0) {
    const users = await authUsersCollection();
    await users.updateOne({ _id: ObjectId.createFromHexString(userId) } as never, {
      $set: flags,
    });
  }
  return userId;
}

async function setClient(userId: string, isClient: boolean): Promise<void> {
  const users = await authUsersCollection();
  await users.updateOne({ _id: ObjectId.createFromHexString(userId) } as never, {
    $set: { isClient },
  });
}

function signIn(userId: string) {
  vi.mocked(requireSession).mockResolvedValue({
    id: userId,
    name: "Người dùng",
    username: "nguoidung",
    image: null,
  });
}

const keys = (ids: readonly ObjectId[]) => ids.map((id) => id.toHexString()).sort();

describe("a project a client's account started", () => {
  let client: string;
  let otherClient: string;
  let staff: string;
  let project: ProjectDocument;
  let teamProject: ProjectDocument;

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    client = await account("Khach", { isClient: true });
    otherClient = await account("Khac", { isClient: true });
    staff = await account("Dung");
    project = await makeProject(client, "Tư liệu của khách");
    teamProject = await makeProject(await account("Studio"), "Việc của đội");
  });

  it("is open to an account that is not a client's, as its viewer", async () => {
    expect(await projectRolesOf(project._id, staff)).toEqual({
      roles: ["viewer"],
      isProjectAdmin: false,
    });
  });

  it("stays closed to another client", async () => {
    expect((await projectRolesOf(project._id, otherClient)).roles).toEqual([]);

    signIn(otherClient);
    await expect(requireProjectContext(project._id)).rejects.toMatchObject({ status: 404 });
  });

  it("leaves the team's own projects as closed as they were", async () => {
    expect((await projectRolesOf(teamProject._id, staff)).roles).toEqual([]);
    expect((await projectRolesOf(teamProject._id, client)).roles).toEqual([]);
  });

  it("gives its creator what any creator has, and nothing on top", async () => {
    expect((await projectRolesOf(project._id, client)).roles).toEqual(["project_admin"]);
  });

  it("lets them watch and download, and do nothing else", async () => {
    const video = await makeVideo(project, { createdBy: client });
    const version = await makeVersion(project, video, { uploadedBy: client });

    signIn(staff);
    const context = await requireProjectContext(project._id);
    expect(context.isClientReviewerOnly).toBe(false);
    for (const capability of ["project.view", "video.view", "version.viewInternal"] as const) {
      expect(context.capabilities.has(capability), capability).toBe(true);
    }
    for (const capability of [
      "comment.internal",
      "comment.client",
      "version.upload",
      "video.create",
      "review.internalDecision",
      "review.clientDecision",
      "project.update",
      "project.members.manage",
    ] as const) {
      expect(context.capabilities.has(capability), capability).toBe(false);
    }

    // The check the download route makes, and the stream's.
    await expect(requireAssetAccess(version._id, "video.view")).resolves.toMatchObject({
      asset: { _id: version._id },
    });

    signIn(otherClient);
    await expect(requireAssetAccess(version._id, "video.view")).rejects.toMatchObject({
      status: 404,
    });
  });

  it("is listed for them, and not for another client", async () => {
    expect(keys(await listAccessibleProjectIds(staff))).toEqual(keys([project._id]));
    expect(await listAccessibleProjectIds(otherClient)).toEqual([]);

    const roles = await projectRolesIn([project._id, teamProject._id], staff);
    expect(roles.get(project._id.toHexString())).toEqual(["viewer"]);
    expect(roles.get(teamProject._id.toHexString())).toEqual([]);

    // On the projects page, and marked as a client's.
    const page = await listProjects({
      visibleProjectIds: await listAccessibleProjectIds(staff),
      viewerId: staff,
    });
    expect(page.items.map((item) => [item.name, item.isClientProject])).toEqual([
      ["Tư liệu của khách", true],
    ]);
    expect(page.items[0]).toMatchObject({ canEdit: false, canDelete: false });
  });

  it("is labelled a client's for the team, and never for a client (D161)", async () => {
    // Invited, another client opens it too, and is still not told.
    await addProjectMember(project, ["client_reviewer"], otherClient);
    const admin = await account("Quan tri", { isAdmin: true });
    // A client whose session carries the id Better Auth wrote (see `accountFilter`).
    const users = await authUsersCollection();
    await users.insertOne({
      _id: new ObjectId(),
      id: "khach-better-auth",
      name: "Khach BA",
      username: "khachba",
      isClient: true,
    } as never);

    const labelled = async (viewerId?: string) =>
      (await listProjects({ visibleProjectIds: [project._id], viewerId })).items.map(
        (item) => item.isClientProject,
      );

    expect(await labelled(staff)).toEqual([true]);
    expect(await labelled(admin)).toEqual([true]);
    expect(await labelled(client)).toEqual([false]);
    expect(await labelled(otherClient)).toEqual([false]);
    expect(await labelled("khach-better-auth")).toEqual([false]);
    // Not told who is looking, it says nothing.
    expect(await labelled()).toEqual([false]);
  });

  it("is not labelled to the client who starts it (D161)", async () => {
    const created = await createProject({
      name: "Gửi cho đội",
      description: "",
      accent: "violet",
      createdBy: client,
    });
    expect(created.isClientProject).toBe(false);

    // The team is told, as before.
    const page = await listProjects({
      visibleProjectIds: [ObjectId.createFromHexString(created.id)],
      viewerId: staff,
    });
    expect(page.items.map((item) => item.isClientProject)).toEqual([true]);
  });

  it("counts among where they may watch, and not where they may upload", async () => {
    expect(keys(await listProjectIdsWithCapability(staff, "video.view"))).toEqual(
      keys([project._id]),
    );
    expect(await listProjectIdsWithCapability(staff, "version.upload")).toEqual([]);
    expect(await listProjectIdsWithCapability(otherClient, "video.view")).toEqual([]);
  });

  it("never gives somebody in it less than somebody who is not", async () => {
    // Added as a client reviewer, an account that is not a client's still
    // views the project whole, as it would without being added at all.
    await addProjectMember(project, ["client_reviewer"], staff);
    expect((await projectRolesOf(project._id, staff)).roles).toEqual(["client_reviewer", "viewer"]);
    expect(await listClientOnlyProjectIds(staff)).toEqual(new Set());

    // A client added that way is only a client there, as before.
    await addProjectMember(project, ["client_reviewer"], otherClient);
    expect((await projectRolesOf(project._id, otherClient)).roles).toEqual(["client_reviewer"]);
    expect(await listClientOnlyProjectIds(otherClient)).toEqual(
      new Set([project._id.toHexString()]),
    );
  });

  it("follows the mark, for projects started before it as well", async () => {
    await setClient(client, false);
    expect((await projectRolesOf(project._id, staff)).roles).toEqual([]);
    expect(await listAccessibleProjectIds(staff)).toEqual([]);

    // Marked again: what it started while unmarked opens too.
    const later = await makeProject(client, "Bắt đầu khi chưa đánh dấu");
    await setClient(client, true);
    expect(keys(await listAccessibleProjectIds(staff))).toEqual(keys([project._id, later._id]));
  });

  it("stays open once its client's account is deleted", async () => {
    // What the client sent in is still the team's to use.
    const users = await authUsersCollection();
    await users.updateOne({ _id: ObjectId.createFromHexString(client) } as never, {
      $set: { deletedAt: new Date(), deletedBy: staff },
    });
    expect((await projectRolesOf(project._id, staff)).roles).toEqual(["viewer"]);
  });

  it("gives an administrator of the installation what they had, and no more", async () => {
    const admin = await account("Quan tri", { isAdmin: true });
    expect((await projectRolesOf(project._id, admin)).roles).toEqual(["project_admin"]);
  });
});
