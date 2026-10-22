import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeOwner,
  makeProject,
  type TestOwner,
} from "@/test/helpers/db";
import {
  addProjectMember,
  makeVersion,
  makeVideo,
  nameUser,
  type TestActor,
} from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  authUsersCollection,
  projectsCollection,
  type ProjectDocument,
} from "@/server/db/collections";
import { getAdminOverview, getMyWorkDashboard } from "@/server/dashboard/dashboard-service";

/**
 * The creator's side of the dashboard, now that nothing is sent by hand.
 *
 * There was a list of drafts waiting to be sent. Uploading sends a version
 * (D143), so a draft is now one that could not be sent, or one an admin
 * reopened — and either is waiting on the creator's next upload, which is the
 * list a person already looks at for that.
 */
describe("the creator's dashboard", () => {
  let owner: TestOwner;
  let project: ProjectDocument;
  let creator: TestActor;
  let reviewer: TestActor;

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
    creator = await addProjectMember(project, ["content_creator"]);
    reviewer = await addProjectMember(project, ["internal_reviewer"]);
  });

  const as = (actor: TestActor) => ({
    id: actor.userId,
    name: "Test",
    username: "test",
    image: null,
  });

  it("lists a draft with the work that wants a new upload", async () => {
    const video = await makeVideo(project, { createdBy: creator.userId, title: "Reopened" });
    await makeVersion(project, video, { uploadedBy: creator.userId, workflowStatus: "draft" });

    const dashboard = await getMyWorkDashboard(as(creator));

    expect(dashboard.changesRequested.map((entry) => entry.title)).toEqual(["Reopened"]);
    // The list of drafts to send is gone, not left empty.
    expect(dashboard).not.toHaveProperty("draftsToSubmit");
  });

  it("shows a client nothing from internal review, even where a card still names them", async () => {
    // Named as an internal reviewer, then made a client: the card still lists
    // them, and the dashboard must not hand a client the internal queue for it.
    const switched = await addProjectMember(project, ["client_reviewer"]);
    const video = await makeVideo(project, {
      createdBy: creator.userId,
      internalReviewerIds: [switched.userId],
      title: "Internal",
    });
    await makeVersion(project, video, {
      uploadedBy: creator.userId,
      workflowStatus: "pending_internal_review",
    });

    expect((await getMyWorkDashboard(as(switched))).internalReview).toEqual([]);
  });

  it("gives an administrator of the installation the overview of every project", async () => {
    // Member of none of them. The overview counted only the projects they had
    // been made admin of, so it was empty or missing for the one account that
    // runs them all (D147).
    await makeProject((await makeOwner()).userId, "Another");
    const admin = new ObjectId().toHexString();
    await nameUser(admin, "Admin");
    const users = await authUsersCollection();
    await users.updateOne({ _id: ObjectId.createFromHexString(admin) } as never, {
      $set: { isAdmin: true },
    });
    const total = await (await projectsCollection()).countDocuments({ status: "active" });

    expect((await getAdminOverview(as({ userId: admin, roles: [] }))).projects.active).toBe(total);
    // Whoever runs one project still sees that one.
    expect((await getAdminOverview(as({ userId: owner.userId, roles: [] }))).projects.active).toBe(
      1,
    );
  });

  it("puts a version that was sent in front of the reviewer, not back with its creator", async () => {
    const video = await makeVideo(project, { createdBy: creator.userId, title: "Sent" });
    await makeVersion(project, video, {
      uploadedBy: creator.userId,
      workflowStatus: "pending_internal_review",
    });

    expect((await getMyWorkDashboard(as(creator))).changesRequested).toEqual([]);
    expect(
      (await getMyWorkDashboard(as(reviewer))).internalReview.map((entry) => entry.title),
    ).toEqual(["Sent"]);
  });
});
