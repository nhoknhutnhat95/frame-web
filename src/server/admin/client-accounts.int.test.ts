import { ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTestDatabase, ensureTestDatabase } from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import { activityLogsCollection, authUsersCollection } from "@/server/db/collections";
import { getAuth } from "@/server/auth/auth";
import { requireSession } from "@/server/auth/session";
import { createUser, listUsers, setClient } from "@/server/admin/admin-service";
import { isClientAccount } from "@/server/db/users";
import { POST as createRoute } from "@/app/api/admin/users/route";
import { PATCH as patchRoute } from "@/app/api/admin/users/[userId]/route";

/**
 * Marking an account as a client's (D160).
 *
 * An administrator's to give and take away, at creation or after, each a line
 * in the log; never the account holder's own to set.
 */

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

beforeEach(async () => {
  await clearTestDatabase();
  vi.mocked(requireSession).mockReset();
  admin = await createUser({
    name: "Quản trị",
    username: "quantri",
    password: "mat-khau-1",
    isAdmin: true,
    createdBy: "setup",
  });
});

const account = (username: string, isClient = false) =>
  createUser({
    name: `Tên ${username}`,
    username,
    password: "mat-khau-1",
    isAdmin: false,
    isClient,
    createdBy: admin.id,
  });

function signInAs(id: string, username: string) {
  vi.mocked(requireSession).mockResolvedValue({ id, name: username, username, image: null });
}

async function linesFor(action: string) {
  const activity = await activityLogsCollection();
  return activity
    .find({ action } as never)
    .sort({ createdAt: 1 })
    .toArray();
}

describe("marking a client's account", () => {
  it("marks one as it is made, and lists it as one", async () => {
    const lan = await account("lan", true);

    expect(await isClientAccount(lan.id)).toBe(true);
    expect((await listUsers()).find((user) => user.id === lan.id)?.isClient).toBe(true);
    expect((await listUsers()).find((user) => user.id === admin.id)?.isClient).toBe(false);

    const [created] = (await linesFor("user.created")).filter((line) => line.entityId === lan.id);
    expect(created?.summary).toBe("Tạo tài khoản khách hàng lan");
  });

  it("marks and unmarks one afterwards, each a line in the log", async () => {
    const lan = await account("lan");
    expect(await isClientAccount(lan.id)).toBe(false);

    await setClient(lan.id, true, admin.id);
    expect(await isClientAccount(lan.id)).toBe(true);

    // Asked again, nothing changes, and nothing more is written.
    await setClient(lan.id, true, admin.id);
    expect((await linesFor("user.client_changed")).map((line) => line.summary)).toEqual([
      "Đánh dấu lan là khách hàng",
    ]);

    await setClient(lan.id, false, admin.id);
    expect(await isClientAccount(lan.id)).toBe(false);
    expect((await linesFor("user.client_changed")).map((line) => line.summary)).toEqual([
      "Đánh dấu lan là khách hàng",
      "Bỏ đánh dấu khách hàng của lan",
    ]);
  });

  it("finds nobody under an id that is nobody's", async () => {
    await expect(setClient(new ObjectId().toHexString(), true, admin.id)).rejects.toThrow(
      "Không có người dùng đó",
    );
  });

  it("is done through the administration routes, and only by an administrator", async () => {
    const lan = await account("lan");
    const patch = (userId: string, body: unknown) =>
      patchRoute(
        new Request(`http://localhost/api/admin/users/${userId}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ userId }) },
      );

    signInAs(lan.id, "lan");
    expect((await patch(lan.id, { isClient: true })).status).toBe(403);
    expect(await isClientAccount(lan.id)).toBe(false);

    signInAs(admin.id, "quantri");
    expect((await patch(lan.id, { isClient: true })).status).toBe(200);
    expect(await isClientAccount(lan.id)).toBe(true);

    const created = await createRoute(
      new Request("http://localhost/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ name: "Minh", username: "minh", password: "1", isClient: true }),
      }),
    );
    expect(created.status).toBe(201);
    const minh = (await (await authUsersCollection()).findOne({ username: "minh" }))!;
    expect(minh.isClient).toBe(true);
  });

  it("is never the account holder's own to set", async () => {
    const auth = await getAuth();
    await auth.api.signUpEmail({
      body: {
        name: "Tự đăng ký",
        username: "tudangky",
        password: "mat-khau-dai",
        email: "",
        isClient: true,
      } as never,
    });
    const users = await authUsersCollection();
    expect((await users.findOne({ username: "tudangky" }))?.isClient).toBeUndefined();

    const signedIn = await auth.api.signInUsername({
      body: { username: "tudangky", password: "mat-khau-dai" },
    });
    const headers = new Headers({ authorization: `Bearer ${signedIn?.token}` });
    await auth.api.updateUser({ body: { name: "Vẫn vậy", isClient: true } as never, headers });

    const record = await users.findOne({ username: "tudangky" });
    expect(record?.name).toBe("Vẫn vậy");
    expect(record?.isClient).toBeUndefined();
  });
});
