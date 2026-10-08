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
  listPendingInvitationsForEmail,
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

const INVITEE = "invitee@example.test";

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

  const invite = (email = INVITEE) =>
    createInvitation({
      project,
      email,
      roles: ["content_creator"],
      invitedBy: owner.userId,
    });

  /* --- Who can be invited ------------------------------------------------ */

  it("refuses a login name nobody could sign in with", async () => {
    // The dialog calls it "tên đăng nhập" and sends whatever was typed. An
    // invitation is matched to the name its invitee signs in with, and sign-in
    // takes an address — so one made out to "tuan" could never be accepted.
    for (const name of ["tuan", "tuan@congty", " "]) {
      await expect(invite(name), name).rejects.toThrow("Tên đăng nhập phải có dạng ban@congty.com");
    }
    expect(await (await projectInvitationsCollection()).countDocuments()).toBe(0);
  });

  /* --- What the link shows before it is redeemed ------------------------- */

  it("describes a live invitation to a signed-out visitor", async () => {
    const { token } = await invite();
    const preview = await previewInvitation(token, null);

    expect(preview.state).toBe("signed_out");
    // The address has to be named, or you cannot tell which account to use.
    expect(preview.detail?.email).toBe(INVITEE);
    expect(preview.detail?.roles).toEqual(["content_creator"]);
    expect(preview.detail?.invitedByName).toBe("Ada Admin");
  });

  it("tells somebody signed in as the wrong account", async () => {
    const { token } = await invite();
    const preview = await previewInvitation(token, {
      id: "someone-else",
      email: "other@example.test",
    });

    expect(preview.state).toBe("wrong_account");
    // Still describes the invitation, so they know which address to use.
    expect(preview.detail?.email).toBe(INVITEE);
  });

  it("is ready for the account it was sent to, whatever the casing", async () => {
    const { token } = await invite();
    const preview = await previewInvitation(token, {
      id: "user-1",
      email: "  INVITEE@Example.TEST ",
    });

    expect(preview.state).toBe("ready");
  });

  it("reports an unknown token as invalid, with nothing attached", async () => {
    const preview = await previewInvitation("not-a-real-token", null);
    expect(preview).toEqual({ state: "invalid", detail: null });
  });

  it("distinguishes revoked, expired and already used", async () => {
    const revoked = await invite("revoked@example.test");
    await revokeInvitation(project._id, revoked.invitation._id, owner.userId);
    expect((await previewInvitation(revoked.token, null)).state).toBe("revoked");

    const expired = await invite("expired@example.test");
    const invitations = await projectInvitationsCollection();
    await invitations.updateOne(
      { _id: expired.invitation._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    expect((await previewInvitation(expired.token, null)).state).toBe("expired");

    const used = await invite("used@example.test");
    await acceptInvitation({
      token: used.token,
      userId: "user-used",
      userEmail: "used@example.test",
    });
    expect((await previewInvitation(used.token, null)).state).toBe("accepted");
  });

  /* --- The in-app list --------------------------------------------------- */

  it("lists what is waiting for an address", async () => {
    await invite();

    const pending = await listPendingInvitationsForEmail(INVITEE);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      projectName: project.name,
      roles: ["content_creator"],
      invitedByName: "Ada Admin",
    });
  });

  it("finds an invitation sent before the account existed", async () => {
    // Keyed on the address, not on an account id, precisely for this case.
    await invite("later@example.test");
    expect(await listPendingInvitationsForEmail("later@example.test")).toHaveLength(1);
  });

  it("never lists somebody else's invitation", async () => {
    await invite();
    expect(await listPendingInvitationsForEmail("nobody@example.test")).toEqual([]);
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
    await acceptInvitation({ token: used.token, userId: "user-a", userEmail: INVITEE });

    expect(await listPendingInvitationsForEmail(INVITEE)).toEqual([]);
  });

  /* --- Accepting from inside the app ------------------------------------- */

  it("joins the project and the workspace when the address matches", async () => {
    const { invitation } = await invite();

    const result = await acceptInvitationById({
      invitationId: invitation._id,
      userId: "user-a",
      userEmail: INVITEE,
    });
    expect(result.projectId).toEqual(project._id);

    const members = await projectMembersCollection();
    const membership = await members.findOne({ projectId: project._id, userId: "user-a" });
    expect(membership?.roles).toEqual(["content_creator"]);
    expect(membership?.status).toBe("active");

    // The project row is the whole of it. Accepting used to also enrol the
    // person in a workspace, because the project sat inside one.
  });

  it("refuses an id whose address is not the caller's, as if it did not exist", async () => {
    // An id is not a secret. Answering differently would confirm it is real.
    const { invitation } = await invite();

    await expect(
      acceptInvitationById({
        invitationId: invitation._id,
        userId: "intruder",
        userEmail: "intruder@example.test",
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
        userEmail: INVITEE,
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
        userEmail: INVITEE,
      }),
    ).rejects.toBeInstanceOf(AppError);

    const used = await invite();
    await acceptInvitationById({
      invitationId: used.invitation._id,
      userId: "user-a",
      userEmail: INVITEE,
    });
    await expect(
      acceptInvitationById({
        invitationId: used.invitation._id,
        userId: "user-b",
        userEmail: INVITEE,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("grants the same thing by link and from inside the app", async () => {
    // Two doors onto one grant: they must not drift apart.
    const byLink = await invite("link@example.test");
    await acceptInvitation({
      token: byLink.token,
      userId: "user-link",
      userEmail: "link@example.test",
    });

    const inApp = await invite("app@example.test");
    await acceptInvitationById({
      invitationId: inApp.invitation._id,
      userId: "user-app",
      userEmail: "app@example.test",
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
