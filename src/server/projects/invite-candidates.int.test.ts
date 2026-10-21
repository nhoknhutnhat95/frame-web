import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeOwner,
  makeProject,
  type TestOwner,
} from "@/test/helpers/db";
import { addProjectMember } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  authUsersCollection,
  projectInvitationsCollection,
  type ProjectDocument,
} from "@/server/db/collections";
import {
  createInvitation,
  listInviteCandidates,
  revokeInvitation,
} from "@/server/projects/project-member-service";

/**
 * The accounts a project's admin picks from when inviting (D145).
 *
 * Typing a login name from memory was the only way in. The list gives the
 * names to choose from, says who is already here or already invited, and gives
 * away nothing else about an account.
 */
describe("the accounts offered when inviting", () => {
  let owner: TestOwner;
  let project: ProjectDocument;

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
    project = await makeProject(owner.userId);
  });

  /** An account as sign-up makes one: an ObjectId, a login name, no address. */
  async function account(name: string, username: string | null): Promise<string> {
    const id = new ObjectId();
    const users = await authUsersCollection();
    await users.insertOne({
      _id: id,
      name,
      ...(username == null ? {} : { username }),
      email: `${id.toHexString()}@login.invalid`,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);
    return id.toHexString();
  }

  const invite = (username: string) =>
    createInvitation({ project, username, roles: ["viewer"], invitedBy: owner.userId });

  it("lists every account by its name and login name, and nothing more", async () => {
    await account("Trần Đức", "duc");
    await account("Nguyễn Thị Ngọc Ánh", "ngoc.anh");
    await account("Bảo", "bao");

    const listed = await listInviteCandidates(project._id);

    // In the order a Vietnamese reader expects of names.
    expect(listed.map((candidate) => candidate.username)).toEqual(["bao", "ngoc.anh", "duc"]);
    // Not the address, not the roles it holds anywhere else.
    expect(Object.keys(listed[0]).sort()).toEqual([
      "id",
      "isInvited",
      "isMember",
      "name",
      "username",
    ]);
  });

  it("says who is already in the project", async () => {
    const member = await account("Mai", "mai");
    await account("Lan", "lan");
    await addProjectMember(project, ["viewer"], member);

    const listed = await listInviteCandidates(project._id);

    expect(listed.find((candidate) => candidate.username === "mai")?.isMember).toBe(true);
    expect(listed.find((candidate) => candidate.username === "lan")?.isMember).toBe(false);
  });

  it("marks a name with an invitation still open here, and only an open one", async () => {
    for (const name of ["open", "revoked", "expired", "declined", "accepted"]) {
      await account(name, name);
      await invite(name);
    }
    const invitations = await projectInvitationsCollection();
    const revoked = await invitations.findOne({ username: "revoked" });
    await revokeInvitation(project._id, revoked!._id, owner.userId);
    const past = new Date(Date.now() - 60_000);
    await invitations.updateOne({ username: "expired" }, { $set: { expiresAt: past } });
    await invitations.updateOne({ username: "declined" }, { $set: { declinedAt: past } });
    await invitations.updateOne({ username: "accepted" }, { $set: { acceptedAt: past } });

    const invited = (await listInviteCandidates(project._id))
      .filter((candidate) => candidate.isInvited)
      .map((candidate) => candidate.username);

    expect(invited).toEqual(["open"]);
  });

  it("does not count an invitation into another project", async () => {
    await account("Hoa", "hoa");
    const elsewhere = await makeProject(owner.userId, "Elsewhere");
    await createInvitation({
      project: elsewhere,
      username: "hoa",
      roles: ["viewer"],
      invitedBy: owner.userId,
    });

    const listed = await listInviteCandidates(project._id);
    expect(listed.find((candidate) => candidate.username === "hoa")?.isInvited).toBe(false);
  });

  it("leaves out an account with no login name to be invited by", async () => {
    await account("Không tên", null);
    expect(await listInviteCandidates(project._id)).toEqual([]);
  });

  it("refuses to invite somebody already here", async () => {
    // Accepting replaces the roles it finds, so this was a way round the
    // roster's own checks. The roster is where a member's roles change.
    const member = await account("Mai", "mai");
    await addProjectMember(project, ["project_admin"], member);

    await expect(invite("mai")).rejects.toMatchObject({ status: 409 });
    await expect(invite("MAI")).rejects.toThrow(/đã ở trong dự án/);
    expect(await (await projectInvitationsCollection()).countDocuments()).toBe(0);
  });

  it("still invites an account from another project, and a name nobody has yet", async () => {
    // A member of somewhere else is nobody here.
    const lan = await account("Lan", "lan");
    const elsewhere = await makeProject(owner.userId, "Elsewhere");
    await addProjectMember(elsewhere, ["content_creator"], lan);

    await expect(invite("lan")).resolves.toMatchObject({ invitation: { username: "lan" } });
    await expect(invite("chua.co")).resolves.toMatchObject({
      invitation: { username: "chua.co" },
    });
  });
});
