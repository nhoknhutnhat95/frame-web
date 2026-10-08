import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import { clearTestDatabase, ensureTestDatabase, makeOwner, makeProject } from "@/test/helpers/db";
import { closeMongoClient, getDb } from "@/server/db/mongodb";
import { COLLECTION_NAMES, PHASE2_COLLECTION_NAMES } from "@/server/db/collections";
import { createIndexes } from "@/server/db/indexes";
import { giveAccountsLoginNames, loginNameFrom } from "@/server/migrations/login-names";
import { listPendingInvitationsFor } from "@/server/projects/project-member-service";

/**
 * Accounts and invitations from before login names.
 *
 * Both were keyed on an address. The migration is the only thing standing
 * between an installation that has people in it and one where nobody can be
 * invited, so what it does to each kind of row is pinned here — above all what
 * it does to an invitation whose address was nobody's, which is the one place
 * it could hand a grant to the wrong person.
 */

const DAY = 24 * 60 * 60 * 1000;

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

/** An account as Better Auth wrote one before the username plugin. */
async function legacyAccount(email: string, name: string, createdAt: Date, username?: string) {
  const db = await getDb();
  const _id = new ObjectId();
  await db.collection(COLLECTION_NAMES.authUsers).insertOne({
    _id,
    name,
    email,
    emailVerified: true,
    createdAt,
    updatedAt: createdAt,
    ...(username ? { username, displayUsername: username } : {}),
  });
  return _id.toHexString();
}

async function usernameOf(id: string): Promise<unknown> {
  const db = await getDb();
  const user = await db
    .collection(COLLECTION_NAMES.authUsers)
    .findOne({ _id: ObjectId.createFromHexString(id) });
  return user?.username;
}

/** An invitation as it was stored when it was made out to an address. */
async function legacyInvitation(
  projectId: ObjectId,
  emailNormalized: string,
  state: Partial<{ expiresAt: Date; acceptedAt: Date; revokedAt: Date; declinedAt: Date }> = {},
) {
  const db = await getDb();
  const _id = new ObjectId();
  await db.collection(PHASE2_COLLECTION_NAMES.projectInvitations).insertOne({
    _id,
    projectId,
    emailNormalized,
    roles: ["viewer"],
    tokenHash: _id.toHexString(),
    invitedBy: "somebody",
    expiresAt: new Date(Date.now() + DAY),
    acceptedAt: null,
    revokedAt: null,
    createdAt: new Date(),
    ...state,
  });
  return _id;
}

async function invitation(id: ObjectId) {
  const db = await getDb();
  return db.collection(PHASE2_COLLECTION_NAMES.projectInvitations).findOne({ _id: id });
}

describe("a login name out of an address", () => {
  it("is the part before the @, in the characters a login name allows", () => {
    expect(loginNameFrom("tuan@congty.com")).toBe("tuan");
    expect(loginNameFrom("Ngoc.Anh_01@Example.COM")).toBe("ngoc.anh_01");
    // A plus-tag is usually what tells two of one person's accounts apart.
    expect(loginNameFrom("tuan+phim@congty.com")).toBe("tuan.phim");
    // What an address allows and a login name does not is dropped.
    expect(loginNameFrom("o'brien!@congty.com")).toBe("obrien");
    // Diacritics come off; the letters under them stay.
    expect(loginNameFrom("Nguyễn Văn Đức")).toBe("nguyen.van.duc");
    expect(loginNameFrom(`${"x".repeat(40)}@congty.com`)).toHaveLength(30);
  });
});

describe("naming the accounts made before login names", () => {
  it("gives each the name its address began with, and leaves the address", async () => {
    const id = await legacyAccount("tuan@congty.com", "Tuấn", new Date("2026-01-01"));
    const db = await getDb();

    const report = await giveAccountsLoginNames(db);

    expect(report.named).toEqual([
      { id, name: "Tuấn", address: "tuan@congty.com", username: "tuan" },
    ]);
    const user = await db
      .collection(COLLECTION_NAMES.authUsers)
      .findOne({ _id: ObjectId.createFromHexString(id) });
    expect(user).toMatchObject({ username: "tuan", displayUsername: "tuan" });
    // Still there: sign-in goes on accepting it, so nobody is locked out.
    expect(user?.email).toBe("tuan@congty.com");
  });

  it("lets the older account keep a name two would share", async () => {
    const newer = await legacyAccount("tuan@khach.vn", "Tuấn B", new Date("2026-03-01"));
    const older = await legacyAccount("tuan@congty.com", "Tuấn A", new Date("2026-01-01"));
    const third = await legacyAccount("tuan@nha.vn", "Tuấn C", new Date("2026-05-01"));

    await giveAccountsLoginNames(await getDb());

    expect(await usernameOf(older)).toBe("tuan");
    expect(await usernameOf(newer)).toBe("tuan2");
    expect(await usernameOf(third)).toBe("tuan3");
  });

  it("never takes a name an account already has", async () => {
    const named = await legacyAccount("x@congty.com", "Has One", new Date("2026-06-01"), "tuan");
    const unnamed = await legacyAccount("tuan@congty.com", "Tuấn", new Date("2026-01-01"));

    const report = await giveAccountsLoginNames(await getDb());

    expect(await usernameOf(named)).toBe("tuan");
    expect(await usernameOf(unnamed)).toBe("tuan2");
    // The one that had a name is not in the report: nothing happened to it.
    expect(report.named.map((account) => account.id)).toEqual([unnamed]);
  });

  it("falls back to the person's name, then to anything at all", async () => {
    // One letter is not a login name.
    const short = await legacyAccount("a@congty.com", "Đỗ Anh", new Date("2026-01-01"));
    const nothing = await legacyAccount("?@congty.com", "", new Date("2026-01-02"));

    await giveAccountsLoginNames(await getDb());

    expect(await usernameOf(short)).toBe("do.anh");
    expect(await usernameOf(nothing)).toBe("user");
  });

  it("finds nothing left to do the second time", async () => {
    await legacyAccount("tuan@congty.com", "Tuấn", new Date("2026-01-01"));
    const db = await getDb();
    await giveAccountsLoginNames(db);

    const again = await giveAccountsLoginNames(db);

    expect(again).toEqual({ named: [], invitations: { matched: 0, revoked: 0, kept: 0 } });
  });

  it("leaves accounts the unique index can be built over", async () => {
    await legacyAccount("tuan@congty.com", "A", new Date("2026-01-01"));
    await legacyAccount("tuan@khach.vn", "B", new Date("2026-01-02"));
    const db = await getDb();

    // The whole of what `pnpm db:indexes` does, migration and index both.
    const reports: unknown[] = [];
    await createIndexes(db, { onLoginNames: (report) => reports.push(report) });
    expect(reports).toHaveLength(1);

    // And the index is real: a second account cannot take a name that is taken.
    await expect(
      db.collection(COLLECTION_NAMES.authUsers).insertOne({ name: "C", username: "tuan" }),
    ).rejects.toMatchObject({ code: 11000 });
  });
});

describe("invitations made out to an address", () => {
  it("makes one out to the new name of the account its address was", async () => {
    const owner = await makeOwner();
    const project = await makeProject(owner.userId);
    await legacyAccount("tuan@congty.com", "Tuấn", new Date("2026-01-01"));
    const id = await legacyInvitation(project._id, "tuan@congty.com");

    const report = await giveAccountsLoginNames(await getDb());

    expect(report.invitations).toEqual({ matched: 1, revoked: 0, kept: 0 });
    const row = await invitation(id);
    expect(row?.username).toBe("tuan");
    expect(row).not.toHaveProperty("emailNormalized");
    expect(row?.revokedAt).toBeNull();
    // Still waiting for the same person, under the name they have now.
    expect(await listPendingInvitationsFor("tuan")).toHaveLength(1);
  });

  it("follows the account, not the spelling, when two addresses began alike", async () => {
    const owner = await makeOwner();
    const project = await makeProject(owner.userId);
    await legacyAccount("tuan@congty.com", "A", new Date("2026-01-01"));
    await legacyAccount("tuan@khach.vn", "B", new Date("2026-02-01"));
    const id = await legacyInvitation(project._id, "tuan@khach.vn");

    await giveAccountsLoginNames(await getDb());

    // The invitation was B's. B is `tuan2` now, and `tuan` is somebody else.
    expect((await invitation(id))?.username).toBe("tuan2");
    expect(await listPendingInvitationsFor("tuan")).toEqual([]);
  });

  it("revokes an open one whose address was nobody's, rather than guess", async () => {
    const owner = await makeOwner();
    const project = await makeProject(owner.userId);
    // An account whose name is what a guess would have landed on.
    await legacyAccount("khach@congty.com", "Somebody Else", new Date("2026-01-01"));
    const id = await legacyInvitation(project._id, "khach@khach.vn");

    const report = await giveAccountsLoginNames(await getDb());

    expect(report.invitations).toEqual({ matched: 0, revoked: 1, kept: 0 });
    const row = await invitation(id);
    // Kept as written, which no account can have as a name.
    expect(row?.username).toBe("khach@khach.vn");
    expect(row?.revokedAt).toBeInstanceOf(Date);
    expect(row).not.toHaveProperty("emailNormalized");
    // The account that happens to be called `khach` is offered nothing.
    expect(await listPendingInvitationsFor("khach")).toEqual([]);
  });

  it("leaves a closed one as it was, apart from the field's name", async () => {
    const owner = await makeOwner();
    const project = await makeProject(owner.userId);
    const accepted = new Date("2026-02-02");
    const used = await legacyInvitation(project._id, "used@khach.vn", { acceptedAt: accepted });
    const expired = await legacyInvitation(project._id, "late@khach.vn", {
      expiresAt: new Date(Date.now() - DAY),
    });

    const report = await giveAccountsLoginNames(await getDb());

    expect(report.invitations).toEqual({ matched: 0, revoked: 0, kept: 2 });
    expect(await invitation(used)).toMatchObject({
      username: "used@khach.vn",
      acceptedAt: accepted,
      revokedAt: null,
    });
    expect((await invitation(expired))?.revokedAt).toBeNull();
  });
});
