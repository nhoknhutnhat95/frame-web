import { ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTestDatabase, ensureTestDatabase, makeOwner, makeProject } from "@/test/helpers/db";
import { addProjectMember, makeVideo, reloadVideo } from "@/test/helpers/workflow";
import { closeMongoClient, getDb } from "@/server/db/mongodb";
import {
  activityLogsCollection,
  authUsersCollection,
  projectInvitationsCollection,
  projectMembersCollection,
  type ProjectDocument,
} from "@/server/db/collections";
import { getAuth } from "@/server/auth/auth";
import { getSessionUser, requireSession } from "@/server/auth/session";
import { isAdmin, userFilter } from "@/server/admin/admin-role";
import {
  createUser,
  deleteUser,
  listDeletedUsers,
  listUsers,
  restoreUser,
  setAdmin,
} from "@/server/admin/admin-service";
import { resolveUserNames } from "@/server/db/users";
import {
  createInvitation,
  listInviteCandidates,
  listProjectMembers,
} from "@/server/projects/project-member-service";
import { DELETE as deleteRoute } from "@/app/api/admin/users/[userId]/route";
import { POST as restoreRoute } from "@/app/api/admin/users/[userId]/restore/route";

/**
 * Deleting an account by hiding it (D157).
 *
 * Nothing is erased: the account stops signing in — at once, whatever session
 * it holds — and drops out of every list of people, while what it did keeps
 * its name.
 */

const { requestHeaders } = vi.hoisted(() => ({ requestHeaders: { value: new Headers() } }));
vi.mock("next/headers", () => ({ headers: async () => requestHeaders.value }));
vi.mock("@/server/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/session")>();
  return { ...actual, requireSession: vi.fn(actual.requireSession) };
});

beforeAll(async () => {
  await ensureTestDatabase();
});

afterAll(async () => {
  await clearTestDatabase();
  await closeMongoClient();
});

let admin: { id: string };
let project: ProjectDocument;

beforeEach(async () => {
  await clearTestDatabase();
  admin = await createUser({
    name: "Quản trị",
    username: "quantri",
    password: "mat-khau-1",
    isAdmin: true,
    createdBy: "setup",
  });
  project = await makeProject((await makeOwner()).userId);
});

const account = (username: string, isAdmin = false) =>
  createUser({
    name: `Tên ${username}`,
    username,
    password: "mat-khau-1",
    isAdmin,
    createdBy: admin.id,
  });

async function signIn(username: string) {
  const auth = await getAuth();
  return auth.api.signInUsername({ body: { username, password: "mat-khau-1" } });
}

describe("deleting an account", () => {
  it("signs it out everywhere and refuses it a session from then on", async () => {
    const lan = await account("lan");
    const { token } = (await signIn("lan"))!;
    // By whichever shape the session row keeps the account's id in.
    const theirs = async () =>
      (await getDb()).collection("session").countDocuments({
        userId: { $in: [lan.id, ...(ObjectId.isValid(lan.id) ? [new ObjectId(lan.id)] : [])] },
      });
    expect(await theirs()).toBe(1);

    await deleteUser(lan.id, admin.id);

    expect(await theirs()).toBe(0);
    const auth = await getAuth();
    expect(
      await auth.api.getSession({ headers: new Headers({ authorization: `Bearer ${token}` }) }),
    ).toBeNull();
    await expect(signIn("lan")).rejects.toThrow();
  });

  it("ends a session it still holds the moment it is deleted, cache or no cache", async () => {
    const lan = await account("lan");
    const { token } = (await signIn("lan"))!;
    requestHeaders.value = new Headers({ authorization: `Bearer ${token}` });
    expect((await getSessionUser())?.id).toBe(lan.id);

    // Marked without the sessions going, as a session read from its cached copy
    // would still be there for a few minutes.
    const users = await authUsersCollection();
    await users.updateOne(userFilter(lan.id), { $set: { deletedAt: new Date() } });

    expect(await getSessionUser()).toBeNull();
  });

  it("hides it from the accounts, keeping its name on what it did", async () => {
    const lan = await account("lan");

    await deleteUser(lan.id, admin.id);

    expect((await listUsers()).map((user) => user.username)).not.toContain("lan");
    expect((await resolveUserNames([lan.id])).get(lan.id)).toBe("Tên lan");
    const activity = await activityLogsCollection();
    expect(await activity.findOne({ action: "user.deleted" })).toMatchObject({
      summary: "Xoá tài khoản lan",
    });
  });

  it("takes it out of every project, its roles kept, and off every card", async () => {
    const lan = await account("lan");
    await addProjectMember(project, ["content_creator", "internal_reviewer"], lan.id);
    const video = await makeVideo(project, {
      createdBy: admin.id,
      internalReviewerIds: [lan.id],
    });
    const invitations = await projectInvitationsCollection();

    await deleteUser(lan.id, admin.id);

    const members = await projectMembersCollection();
    expect(await members.findOne({ userId: lan.id })).toMatchObject({
      status: "suspended",
      roles: ["content_creator", "internal_reviewer"],
    });
    expect((await reloadVideo(video._id)).internalReviewerIds).not.toContain(lan.id);
    expect((await listProjectMembers(project)).map((member) => member.userId)).not.toContain(
      lan.id,
    );
    expect((await listInviteCandidates(project._id)).map((c) => c.username)).not.toContain("lan");
    await expect(
      createInvitation({ project, username: "lan", roles: ["viewer"], invitedBy: admin.id }),
    ).rejects.toThrow("Tài khoản này đã bị xoá");
    expect(await invitations.countDocuments({ username: "lan", revokedAt: null })).toBe(0);
  });

  it("revokes the invitations still open to its name", async () => {
    await account("lan");
    const other = await makeProject((await makeOwner()).userId);
    await createInvitation({
      project: other,
      username: "lan",
      roles: ["viewer"],
      invitedBy: admin.id,
    });
    const users = await authUsersCollection();
    const record = await users.findOne({ username: "lan" });

    await deleteUser(record!.id ?? String(record!._id), admin.id);

    const invitations = await projectInvitationsCollection();
    expect(await invitations.findOne({ username: "lan" })).toMatchObject({
      revokedAt: expect.any(Date),
    });
  });

  it("will not delete the account doing the deleting", async () => {
    await expect(deleteUser(admin.id, admin.id)).rejects.toThrow(
      "Không tự xoá được tài khoản của chính mình",
    );
  });

  it("keeps an administrator, and does not count a deleted one as one", async () => {
    const minh = await account("minh", true);

    await deleteUser(minh.id, admin.id);
    expect(await isAdmin(minh.id)).toBe(false);

    // Minh is gone, so this is the last administrator.
    await expect(setAdmin(admin.id, false, admin.id)).rejects.toThrow(
      "Đây là quản trị viên cuối cùng",
    );
  });

  it("will not delete the last administrator", async () => {
    const lan = await account("lan");
    await setAdmin(lan.id, true, admin.id);
    await setAdmin(admin.id, false, lan.id);

    await expect(deleteUser(lan.id, admin.id)).rejects.toThrow("Đây là quản trị viên cuối cùng");
  });

  it("finds nothing to delete twice", async () => {
    const lan = await account("lan");
    await deleteUser(lan.id, admin.id);

    await expect(deleteUser(lan.id, admin.id)).rejects.toThrow("Không có người dùng đó");
  });

  it("is done only by an administrator", async () => {
    const lan = await account("lan");
    const minh = await account("minh");
    vi.mocked(requireSession).mockResolvedValueOnce({
      id: minh.id,
      name: "Tên minh",
      username: "minh",
      image: null,
    });

    const response = await deleteRoute(
      new Request(`http://localhost/api/admin/users/${lan.id}`, { method: "DELETE" }),
      { params: Promise.resolve({ userId: lan.id }) },
    );

    expect(response.status).toBe(403);
    expect((await listUsers()).map((user) => user.username)).toContain("lan");
  });
});

describe("restoring a deleted account", () => {
  it("lets it sign in again, with its old password, and lists it again", async () => {
    const lan = await account("lan");
    await deleteUser(lan.id, admin.id);

    await restoreUser(lan.id, admin.id);

    expect((await signIn("lan"))?.user.id).toBe(lan.id);
    expect((await listUsers()).map((user) => user.username)).toContain("lan");
    expect((await listDeletedUsers()).map((user) => user.username)).not.toContain("lan");
    const activity = await activityLogsCollection();
    expect(await activity.findOne({ action: "user.restored" })).toMatchObject({
      summary: "Khôi phục tài khoản lan",
    });
  });

  it("gives back the memberships its deletion suspended, and only those", async () => {
    const lan = await account("lan");
    await addProjectMember(project, ["content_creator", "internal_reviewer"], lan.id);
    const elsewhere = await makeProject((await makeOwner()).userId);
    await addProjectMember(elsewhere, ["viewer"], lan.id);
    const members = await projectMembersCollection();
    // Suspended there by that project's own admin, before the account went.
    await members.updateOne(
      { projectId: elsewhere._id, userId: lan.id },
      { $set: { status: "suspended" } },
    );
    await deleteUser(lan.id, admin.id);

    await restoreUser(lan.id, admin.id);

    const here = await members.findOne({ projectId: project._id, userId: lan.id });
    expect(here).toMatchObject({
      status: "active",
      roles: ["content_creator", "internal_reviewer"],
    });
    expect(here?.suspendedWithAccount).toBeUndefined();
    expect(await members.findOne({ projectId: elsewhere._id, userId: lan.id })).toMatchObject({
      status: "suspended",
    });
    expect((await listProjectMembers(project)).map((member) => member.userId)).toContain(lan.id);
  });

  it("lists the deleted, the most recently deleted first, with who deleted them", async () => {
    const lan = await account("lan");
    const minh = await account("minh");
    await deleteUser(lan.id, admin.id);
    await deleteUser(minh.id, admin.id);
    const users = await authUsersCollection();
    await users.updateOne(userFilter(lan.id), {
      $set: { deletedAt: new Date(Date.now() - 60_000) },
    });

    const deleted = await listDeletedUsers();

    expect(deleted.map((user) => user.username)).toEqual(["minh", "lan"]);
    expect(deleted[0]).toMatchObject({ name: "Tên minh", deletedByName: "Quản trị" });
  });

  it("makes an administrator one again", async () => {
    const minh = await account("minh", true);
    await deleteUser(minh.id, admin.id);

    await restoreUser(minh.id, admin.id);

    expect(await isAdmin(minh.id)).toBe(true);
  });

  it("finds nothing to restore in an account that was never deleted", async () => {
    const lan = await account("lan");

    await expect(restoreUser(lan.id, admin.id)).rejects.toThrow("Không có tài khoản đã xoá đó");
  });

  it("is done only by an administrator", async () => {
    const lan = await account("lan");
    const minh = await account("minh");
    await deleteUser(lan.id, admin.id);
    vi.mocked(requireSession).mockResolvedValueOnce({
      id: minh.id,
      name: "Tên minh",
      username: "minh",
      image: null,
    });

    const response = await restoreRoute(
      new Request(`http://localhost/api/admin/users/${lan.id}/restore`, { method: "POST" }),
      { params: Promise.resolve({ userId: lan.id }) },
    );

    expect(response.status).toBe(403);
    expect((await listDeletedUsers()).map((user) => user.username)).toContain("lan");
  });
});
