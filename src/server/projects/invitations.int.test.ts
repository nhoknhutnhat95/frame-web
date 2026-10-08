import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeProject,
  makeOwner,
  type TestOwner,
} from "@/test/helpers/db";
import { nameUser } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  projectInvitationsCollection,
  projectMembersCollection,
  type ProjectDocument,
} from "@/server/db/collections";
import {
  acceptInvitation,
  acceptInvitationById,
  createInvitation,
  listPendingInvitationsFor,
  previewInvitation,
  revokeInvitation,
} from "@/server/projects/project-member-service";
import { AppError } from "@/lib/errors";

/**
 * Joining a project by invitation, by link and from inside the app.
 *
 * Nothing is emailed, so the link has to be passed on by hand and can be lost.
 * The in-app path is the copy that cannot go missing — and because only the
 * hash of the token is stored, it works from the invitation's id instead. An id
 * is not a secret, so the tests below care most about what stops somebody
 * naming one that is not theirs.
 */

const INVITEE = "invitee";

describe("project invitations", () => {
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
    await nameUser(owner.userId, "Ada Admin");
  });

  const invite = (username = INVITEE) =>
    createInvitation({
      project,
      username,
      roles: ["content_creator"],
      invitedBy: owner.userId,
    });

  /* --- Who can be invited ------------------------------------------------ */

  it("refuses a name no account could have", async () => {
    // An address above all: that is what an invitation used to be made out to,
    // and no account's login name can be one, so nobody could ever accept it.
    for (const name of ["invitee@example.test", "a", "tuấn", "tuan anh", " "]) {
      await expect(invite(name), name).rejects.toThrow(/^Tên đăng nhập dài 2–30 ký tự/);
    }
    expect(await (await projectInvitationsCollection()).countDocuments()).toBe(0);
  });

  it("makes the invitation out to the name lowered, however it was typed", async () => {
    const { invitation } = await invite("  Ngoc.Anh_01 ");
    expect(invitation.username).toBe("ngoc.anh_01");
    expect(await listPendingInvitationsFor("NGOC.ANH_01")).toHaveLength(1);
  });

  it("offers nothing to an account with no login name", async () => {
    // A session cached across the arrival of login names carries none for a
    // few minutes. An empty name must match nothing — least of all an
    // invitation, which is a grant.
    const { token, invitation } = await invite();

    expect(await listPendingInvitationsFor("")).toEqual([]);
    expect((await previewInvitation(token, { id: "user-a", username: "" })).state).toBe(
      "wrong_account",
    );
    await expect(acceptInvitation({ token, userId: "user-a", username: "" })).rejects.toMatchObject(
      { status: 403 },
    );
    await expect(
      acceptInvitationById({ invitationId: invitation._id, userId: "user-a", username: "" }),
    ).rejects.toMatchObject({ status: 404 });

    // Not even a row made out to nothing, which nothing here would write: two
    // empty names are equal, and that must not be read as a match.
    const invitations = await projectInvitationsCollection();
    const blank = { ...invitation, _id: new ObjectId(), tokenHash: "blank", username: "" };
    await invitations.insertOne(blank);

    expect(await listPendingInvitationsFor("")).toEqual([]);
    await expect(
      acceptInvitationById({ invitationId: blank._id, userId: "user-a", username: "" }),
    ).rejects.toMatchObject({ status: 404 });
    const members = await projectMembersCollection();
    expect(await members.findOne({ projectId: project._id, userId: "user-a" })).toBeNull();
  });

  /* --- What the link shows before it is redeemed ------------------------- */

  it("describes a live invitation to a signed-out visitor", async () => {
    const { token } = await invite();
    const preview = await previewInvitation(token, null);

    expect(preview.state).toBe("signed_out");
    // The login name has to be given, or you cannot tell which account to use.
    expect(preview.detail?.username).toBe(INVITEE);
    expect(preview.detail?.roles).toEqual(["content_creator"]);
    expect(preview.detail?.invitedByName).toBe("Ada Admin");
  });

  it("tells somebody signed in as the wrong account", async () => {
    const { token } = await invite();
    const preview = await previewInvitation(token, {
      id: "someone-else",
      username: "other",
    });

    expect(preview.state).toBe("wrong_account");
    // Still describes the invitation, so they know which account to use.
    expect(preview.detail?.username).toBe(INVITEE);
  });

  it("is ready for the account it is made out to, whatever the casing", async () => {
    const { token } = await invite();
    const preview = await previewInvitation(token, {
      id: "user-1",
      username: "  INVITEE ",
    });

    expect(preview.state).toBe("ready");
  });

  it("reports an unknown token as invalid, with nothing attached", async () => {
    const preview = await previewInvitation("not-a-real-token", null);
    expect(preview).toEqual({ state: "invalid", detail: null });
  });

  it("distinguishes revoked, expired and already used", async () => {
    const revoked = await invite("revoked");
    await revokeInvitation(project._id, revoked.invitation._id, owner.userId);
    expect((await previewInvitation(revoked.token, null)).state).toBe("revoked");

    const expired = await invite("expired");
    const invitations = await projectInvitationsCollection();
    await invitations.updateOne(
      { _id: expired.invitation._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    expect((await previewInvitation(expired.token, null)).state).toBe("expired");

    const used = await invite("used");
    await acceptInvitation({
      token: used.token,
      userId: "user-used",
      username: "used",
    });
    expect((await previewInvitation(used.token, null)).state).toBe("accepted");
  });

  /* --- The in-app list --------------------------------------------------- */

  it("lists what is waiting for a login name", async () => {
    await invite();

    const pending = await listPendingInvitationsFor(INVITEE);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      projectName: project.name,
      roles: ["content_creator"],
      invitedByName: "Ada Admin",
    });
  });

  it("finds an invitation sent before the account existed", async () => {
    // Keyed on the name, not on an account id, precisely for this case.
    await invite("later");
    expect(await listPendingInvitationsFor("later")).toHaveLength(1);
  });

  it("never lists somebody else's invitation", async () => {
    await invite();
    expect(await listPendingInvitationsFor("nobody")).toEqual([]);
  });

  it("omits revoked, expired and spent invitations", async () => {
    const revoked = await invite();
    await revokeInvitation(project._id, revoked.invitation._id, owner.userId);

    const expired = await invite();
    const invitations = await projectInvitationsCollection();
    await invitations.updateOne(
      { _id: expired.invitation._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );

    const used = await invite();
    await acceptInvitation({ token: used.token, userId: "user-a", username: INVITEE });

    expect(await listPendingInvitationsFor(INVITEE)).toEqual([]);
  });

  /* --- Accepting from inside the app ------------------------------------- */

  it("joins the project when the login name matches", async () => {
    const { invitation } = await invite();

    const result = await acceptInvitationById({
      invitationId: invitation._id,
      userId: "user-a",
      username: INVITEE,
    });
    expect(result.projectId).toEqual(project._id);

    const members = await projectMembersCollection();
    const membership = await members.findOne({ projectId: project._id, userId: "user-a" });
    expect(membership?.roles).toEqual(["content_creator"]);
    expect(membership?.status).toBe("active");

    // The project row is the whole of it. Accepting used to also enrol the
    // person in a workspace, because the project sat inside one.
  });

  it("refuses an id made out to somebody else, as if it did not exist", async () => {
    // An id is not a secret. Answering differently would confirm it is real.
    const { invitation } = await invite();

    await expect(
      acceptInvitationById({
        invitationId: invitation._id,
        userId: "intruder",
        username: "intruder",
      }),
    ).rejects.toMatchObject({ status: 404 });

    const members = await projectMembersCollection();
    expect(await members.findOne({ projectId: project._id, userId: "intruder" })).toBeNull();
  });

  it("refuses an id that does not exist", async () => {
    await expect(
      acceptInvitationById({
        invitationId: new ObjectId(),
        userId: "user-a",
        username: INVITEE,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("refuses a revoked, expired or already used invitation", async () => {
    const revoked = await invite();
    await revokeInvitation(project._id, revoked.invitation._id, owner.userId);
    await expect(
      acceptInvitationById({
        invitationId: revoked.invitation._id,
        userId: "user-a",
        username: INVITEE,
      }),
    ).rejects.toBeInstanceOf(AppError);

    const used = await invite();
    await acceptInvitationById({
      invitationId: used.invitation._id,
      userId: "user-a",
      username: INVITEE,
    });
    await expect(
      acceptInvitationById({
        invitationId: used.invitation._id,
        userId: "user-b",
        username: INVITEE,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("grants the same thing by link and from inside the app", async () => {
    // Two doors onto one grant: they must not drift apart.
    const byLink = await invite("link");
    await acceptInvitation({
      token: byLink.token,
      userId: "user-link",
      username: "link",
    });

    const inApp = await invite("app");
    await acceptInvitationById({
      invitationId: inApp.invitation._id,
      userId: "user-app",
      username: "app",
    });

    const members = await projectMembersCollection();
    const [viaLink, viaApp] = await Promise.all([
      members.findOne({ projectId: project._id, userId: "user-link" }),
      members.findOne({ projectId: project._id, userId: "user-app" }),
    ]);

    expect(viaApp?.roles).toEqual(viaLink?.roles);
    expect(viaApp?.status).toEqual(viaLink?.status);
    expect(viaApp?.invitedBy).toEqual(viaLink?.invitedBy);
  });
});
