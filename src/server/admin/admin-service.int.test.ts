import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearTestDatabase, ensureTestDatabase } from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import { authUsersCollection } from "@/server/db/collections";
import { getAuth } from "@/server/auth/auth";
import { isAdmin } from "@/server/admin/admin-role";
import { createUser, listUsers, setAdmin, setPassword } from "@/server/admin/admin-service";

/**
 * Administering the installation.
 *
 * The one role that is not a project role, because the two things it is for —
 * making an account and reading the whole audit log — do not happen inside a
 * project, so no project role could grant them.
 */
beforeAll(async () => {
  await ensureTestDatabase();
});

afterAll(async () => {
  await clearTestDatabase();
  await closeMongoClient();
});

beforeEach(async () => {
  await clearTestDatabase();
});

describe("creating an account", () => {
  const make = (over: Partial<Parameters<typeof createUser>[0]> = {}) =>
    createUser({
      name: "Ada Lovelace",
      username: "ada",
      password: "111",
      isAdmin: false,
      createdBy: "somebody",
      ...over,
    });

  it("makes one that signs in by its login name", async () => {
    const user = await make();
    const auth = await getAuth();

    // Through the endpoint the sign-in form calls, not a look at the row: the
    // account is only real if that lets it in.
    const signedIn = await auth.api.signInUsername({
      body: { username: "ada", password: "111" },
    });
    expect(signedIn?.user.id).toBe(user.id);
    expect(signedIn?.token).toBeTruthy();

    await expect(
      auth.api.signInUsername({ body: { username: "ada", password: "wrong" } }),
    ).rejects.toThrow();
  });

  it("gives it an address that is nobody's, and never the login name", async () => {
    const user = await make();
    const record = await (await authUsersCollection()).findOne({ username: "ada" });

    // Better Auth will not make an account without one. It is a placeholder:
    // reserved, random, and not derived from anything about the account.
    expect(record?.email).toMatch(/^[0-9a-f-]{36}@login\.invalid$/);
    expect(record?.email).not.toContain("ada");
    expect(user).not.toHaveProperty("email");
  });

  it("hashes the password the way sign-in reads it", async () => {
    const user = await make();
    const context = await (await getAuth()).$context;

    // Verified with Better Auth's own hasher, because that is what sign-in
    // uses: a password written any other way is one nobody can log in with.
    const account = await context.internalAdapter.findAccountByUserId(user.id);
    const hash = account[0]?.password;
    expect(hash).toBeTruthy();
    expect(await context.password.verify({ hash: hash!, password: "111" })).toBe(true);
    expect(await context.password.verify({ hash: hash!, password: "wrong" })).toBe(false);
  });

  it("takes a password shorter than sign-up would allow", async () => {
    // Deliberate. An administrator handing somebody their first password is a
    // different act from a person choosing their own, and sign-up's minimum
    // length is a rule about the second.
    await expect(make({ password: "1" })).resolves.toBeDefined();
  });

  it("refuses a login name somebody already has", async () => {
    await make();
    await expect(make({ name: "Someone Else" })).rejects.toThrow(
      /đã có người dùng tên đăng nhập đó/i,
    );
  });

  it("refuses a name that is not a login name, and says what one looks like", async () => {
    // An address above all: that is what this field used to take, and an
    // account made under one now could not be signed in to by name.
    for (const username of ["ada@example.test", "a", "tuấn", "tuan anh", "x".repeat(31), ""]) {
      await expect(make({ username }), username).rejects.toThrow(/^Tên đăng nhập dài 2–30 ký tự/);
    }
    expect(await (await authUsersCollection()).countDocuments()).toBe(0);
  });

  it("takes a login name however it was typed, and keeps it lowered", async () => {
    const user = await make({ username: "  Ngoc.Anh_01 " });
    expect(user.username).toBe("ngoc.anh_01");

    // One account whatever the capitals, at the door and in the list.
    const auth = await getAuth();
    const signedIn = await auth.api.signInUsername({
      body: { username: "NGOC.anh_01", password: "111" },
    });
    expect(signedIn?.user.id).toBe(user.id);
    await expect(make({ username: "NGOC.ANH_01" })).rejects.toThrow(/đã có người dùng/i);
  });

  it("lists an account by its login name", async () => {
    await make();
    const [listed] = await listUsers();
    expect(listed.username).toBe("ada");
    expect(listed).not.toHaveProperty("email");
  });

  it("grants the administrator role when asked, and lists it", async () => {
    const user = await make({ isAdmin: true });
    expect(await isAdmin(user.id)).toBe(true);

    const listed = await listUsers();
    expect(listed.find((entry) => entry.id === user.id)?.isAdmin).toBe(true);
  });
});

describe("the administrator role", () => {
  async function twoAdmins() {
    const first = await createUser({
      name: "First",
      username: "first",
      password: "111",
      isAdmin: true,
      createdBy: "setup",
    });
    const second = await createUser({
      name: "Second",
      username: "second",
      password: "111",
      isAdmin: true,
      createdBy: "setup",
    });
    return { first, second };
  }

  it("refuses to remove the last one", async () => {
    const only = await createUser({
      name: "Only",
      username: "only",
      password: "111",
      isAdmin: true,
      createdBy: "setup",
    });

    // There is nobody above an administrator to put the role back, so an
    // installation with none is one where no account can ever be created again.
    await expect(setAdmin(only.id, false, "setup")).rejects.toThrow(/quản trị viên cuối cùng/i);
    expect(await isAdmin(only.id)).toBe(true);
  });

  it("removes one while another remains", async () => {
    const { first, second } = await twoAdmins();

    await setAdmin(first.id, false, second.id);
    expect(await isAdmin(first.id)).toBe(false);
    expect(await isAdmin(second.id)).toBe(true);
  });

  it("says no for somebody who was never one", async () => {
    const plain = await createUser({
      name: "Plain",
      username: "plain",
      password: "111",
      isAdmin: false,
      createdBy: "setup",
    });
    expect(await isAdmin(plain.id)).toBe(false);
    // And for an id belonging to nobody at all.
    expect(await isAdmin("not-a-user")).toBe(false);
  });
});

describe("setting a password", () => {
  it("replaces the old one", async () => {
    const user = await createUser({
      name: "Reset Me",
      username: "reset",
      password: "111",
      isAdmin: false,
      createdBy: "setup",
    });

    await setPassword(user.id, "222", "setup");

    const context = await (await getAuth()).$context;
    const account = await context.internalAdapter.findAccountByUserId(user.id);
    const hash = account[0]!.password!;
    expect(await context.password.verify({ hash, password: "222" })).toBe(true);
    // The old one stops working, which is the point of setting a new one.
    expect(await context.password.verify({ hash, password: "111" })).toBe(false);
  });

  it("records nothing of the password itself", async () => {
    const user = await createUser({
      name: "Quiet",
      username: "quiet",
      password: "111",
      isAdmin: false,
      createdBy: "setup",
    });
    await setPassword(user.id, "hunter2", "setup");

    const users = await authUsersCollection();
    const record = await users.findOne({ username: "quiet" });
    expect(JSON.stringify(record)).not.toContain("hunter2");
  });
});
