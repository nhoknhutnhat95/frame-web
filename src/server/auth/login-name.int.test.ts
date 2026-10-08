import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearTestDatabase, ensureTestDatabase } from "@/test/helpers/db";
import { closeMongoClient, getDb } from "@/server/db/mongodb";
import { authUsersCollection } from "@/server/db/collections";
import { getAuth } from "@/server/auth/auth";
import { giveAccountsLoginNames } from "@/server/migrations/login-names";

/**
 * Signing up and signing in by login name, through Better Auth itself.
 *
 * These go through `auth.api`, which runs the same hooks and the same handlers
 * as the HTTP endpoints the forms call. What is ours here is thin — a plugin's
 * options and one hook — and all of it is the kind of thing that keeps working
 * in a unit test and stops working at the door.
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

const PASSWORD = "mat-khau-dai";

async function signUp(body: Record<string, unknown>) {
  const auth = await getAuth();
  return auth.api.signUpEmail({
    body: { name: "Tuấn", password: PASSWORD, email: "", ...body } as never,
  });
}

describe("signing up", () => {
  it("makes an account known by its login name, lowered", async () => {
    const created = await signUp({ username: "Tuan.Do" });

    expect(created.user).toMatchObject({ name: "Tuấn", username: "tuan.do" });
    const record = await (await authUsersCollection()).findOne({ username: "tuan.do" });
    expect(record).not.toBeNull();
  });

  it("throws away whatever address it was sent", async () => {
    // The endpoint is still Better Auth's `/sign-up/email`. A real address in
    // the request must not become the account's: nothing here is an address.
    await signUp({ username: "tuan", email: "tuan@congty.com" });

    const record = await (await authUsersCollection()).findOne({ username: "tuan" });
    expect(record?.email).toMatch(/^[0-9a-f-]{36}@login\.invalid$/);
  });

  it("refuses one with no login name, or with something that is not one", async () => {
    for (const username of [undefined, "", "tuan@congty.com", "a", "tuấn", "tuan anh", 7]) {
      await expect(signUp({ username }), String(username)).rejects.toThrow(
        /^Tên đăng nhập dài 2–30 ký tự/,
      );
    }
    expect(await (await authUsersCollection()).countDocuments()).toBe(0);
  });

  it("refuses a login name somebody has, whatever the capitals", async () => {
    await signUp({ username: "tuan" });
    await expect(signUp({ username: "TUAN" })).rejects.toThrow();
    expect(await (await authUsersCollection()).countDocuments()).toBe(1);
  });
});

describe("signing in", () => {
  it("takes the login name and the password", async () => {
    const created = await signUp({ username: "tuan" });
    const auth = await getAuth();

    const signedIn = await auth.api.signInUsername({
      body: { username: "Tuan", password: PASSWORD },
    });
    expect(signedIn?.user.id).toBe(created.user.id);
    expect(signedIn?.token).toBeTruthy();

    await expect(
      auth.api.signInUsername({ body: { username: "tuan", password: "sai-mat-khau" } }),
    ).rejects.toThrow();
    await expect(
      auth.api.signInUsername({ body: { username: "ai-do", password: PASSWORD } }),
    ).rejects.toThrow();
  });

  it("takes at the door every name the rule allows", async () => {
    // The plugin has a rule of its own: three characters at least, and no
    // hyphen. Ours is the one the forms state, so ours has to be the one the
    // door applies, or a name the form accepted is an account nobody can open.
    const auth = await getAuth();
    for (const username of ["an", "ngoc.anh_khach-01"]) {
      const created = await signUp({ username });
      const signedIn = await auth.api.signInUsername({ body: { username, password: PASSWORD } });
      expect(signedIn?.user.id, username).toBe(created.user.id);
    }
  });

  it("still lets an older account in by the address it was made with", async () => {
    // Made the way accounts were before login names: an address and no name.
    const auth = await getAuth();
    const context = await auth.$context;
    const legacy = await context.internalAdapter.createUser({
      name: "Người Cũ",
      email: "cu@congty.com",
      emailVerified: true,
    });
    await context.internalAdapter.createAccount({
      userId: String(legacy.id),
      providerId: "credential",
      accountId: String(legacy.id),
      password: await context.password.hash(PASSWORD),
    });

    await giveAccountsLoginNames(await getDb());

    // The name it was given works...
    const byName = await auth.api.signInUsername({
      body: { username: "cu", password: PASSWORD },
    });
    expect(byName?.user.id).toBe(String(legacy.id));

    // ...and so does what its owner has saved in their browser.
    const byAddress = await auth.api.signInEmail({
      body: { email: "cu@congty.com", password: PASSWORD },
    });
    expect(byAddress.user.id).toBe(String(legacy.id));
    expect(byAddress.user).toMatchObject({ username: "cu" });
  });
});

describe("a login name once made", () => {
  it("is not the account holder's to change", async () => {
    await signUp({ username: "tuan" });
    const auth = await getAuth();
    const signedIn = await auth.api.signInUsername({
      body: { username: "tuan", password: PASSWORD },
    });
    const headers = new Headers({ authorization: `Bearer ${signedIn?.token}` });

    // The username plugin would allow this. Invitations are made out to a
    // login name and the audit log names accounts by one.
    await expect(
      auth.api.updateUser({ body: { username: "khac" } as never, headers }),
    ).rejects.toThrow("Không tự đổi được tên đăng nhập");
    await expect(
      auth.api.updateUser({ body: { displayUsername: "Khac" } as never, headers }),
    ).rejects.toThrow("Không tự đổi được tên đăng nhập");

    const users = await authUsersCollection();
    expect(await users.countDocuments({ username: "tuan" })).toBe(1);
    expect(await users.countDocuments({ username: "khac" })).toBe(0);

    // Everything else about the account still is.
    await auth.api.updateUser({ body: { name: "Tuấn Đỗ" }, headers });
    expect((await users.findOne({ username: "tuan" }))?.name).toBe("Tuấn Đỗ");
  });
});
