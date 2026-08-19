import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeProject,
  makeWorkspace,
  type TestWorkspace,
} from "@/test/helpers/db";
import { addProjectMember, nameUser } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import { projectMembersCollection } from "@/server/db/collections";
import type { ProjectDocument } from "@/server/db/collections";
import {
  assertReviewersAreMembers,
  findStaleReviewers,
  listAssignableReviewers,
} from "@/server/projects/reviewer-assignment";
import { updateProject } from "@/server/projects/project-service";
import { AppError } from "@/lib/errors";

/**
 * Who may be named as a reviewer.
 *
 * The rule that matters here is that assignment cannot invent access: naming
 * someone who has no role, no active membership, or belongs to another project
 * has to fail loudly rather than produce a video nobody can review.
 */

describe("reviewer assignment", () => {
  let workspace: TestWorkspace;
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
    workspace = await makeWorkspace("workspace_owner", "rev");
    project = await makeProject(workspace.workspaceId, workspace.userId);
  });

  it("accepts a member who holds the matching role", async () => {
    const reviewer = await addProjectMember(project, ["internal_reviewer"]);
    await expect(
      assertReviewersAreMembers(project._id, [reviewer.userId], "internal_reviewer"),
    ).resolves.toBeUndefined();
  });

  it("rejects a member who lacks the role", async () => {
    const creator = await addProjectMember(project, ["content_creator"]);
    await expect(
      assertReviewersAreMembers(project._id, [creator.userId], "internal_reviewer"),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("rejects an internal reviewer named as a client reviewer", async () => {
    const reviewer = await addProjectMember(project, ["internal_reviewer"]);
    await expect(
      assertReviewersAreMembers(project._id, [reviewer.userId], "client_reviewer"),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("rejects a suspended member", async () => {
    const reviewer = await addProjectMember(project, ["internal_reviewer"]);
    const members = await projectMembersCollection();
    await members.updateOne({ userId: reviewer.userId }, { $set: { status: "suspended" } });

    await expect(
      assertReviewersAreMembers(project._id, [reviewer.userId], "internal_reviewer"),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("rejects the whole list when one name is invalid", async () => {
    const good = await addProjectMember(project, ["internal_reviewer"]);
    const bad = await addProjectMember(project, ["viewer"]);

    await expect(
      assertReviewersAreMembers(project._id, [good.userId, bad.userId], "internal_reviewer"),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("rejects a member of a different project", async () => {
    const other = await makeProject(workspace.workspaceId, workspace.userId);
    const reviewer = await addProjectMember(other, ["internal_reviewer"]);

    await expect(
      assertReviewersAreMembers(project._id, [reviewer.userId], "internal_reviewer"),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("treats an empty list as a valid clearing", async () => {
    await expect(
      assertReviewersAreMembers(project._id, [], "internal_reviewer"),
    ).resolves.toBeUndefined();
  });

  /* --- The pickable list ------------------------------------------------ */

  it("lists each role separately, by name", async () => {
    const internal = await addProjectMember(project, ["internal_reviewer"]);
    const client = await addProjectMember(project, ["client_reviewer"]);
    const creator = await addProjectMember(project, ["content_creator"]);
    await nameUser(internal.userId, "Ingrid");
    await nameUser(client.userId, "Cleo");
    await nameUser(creator.userId, "Cass");

    const options = await listAssignableReviewers(project._id);

    expect(options.internal_reviewer.map((entry) => entry.name)).toEqual(["Ingrid"]);
    expect(options.client_reviewer.map((entry) => entry.name)).toEqual(["Cleo"]);
    // A creator is not a reviewer and must not be offered as one.
    expect([...options.internal_reviewer, ...options.client_reviewer]).not.toContainEqual(
      expect.objectContaining({ userId: creator.userId }),
    );
  });

  it("lists someone holding both roles under both", async () => {
    const both = await addProjectMember(project, ["internal_reviewer", "client_reviewer"]);
    await nameUser(both.userId, "Bea");

    const options = await listAssignableReviewers(project._id);
    expect(options.internal_reviewer).toHaveLength(1);
    expect(options.client_reviewer).toHaveLength(1);
  });

  it("omits suspended members from the pickable list", async () => {
    const reviewer = await addProjectMember(project, ["internal_reviewer"]);
    const members = await projectMembersCollection();
    await members.updateOne({ userId: reviewer.userId }, { $set: { status: "suspended" } });

    const options = await listAssignableReviewers(project._id);
    expect(options.internal_reviewer).toHaveLength(0);
  });

  /* --- Stale assignments ------------------------------------------------ */

  it("reports an assignment whose role was taken away", async () => {
    const reviewer = await addProjectMember(project, ["internal_reviewer"]);
    const still = await addProjectMember(project, ["internal_reviewer"]);

    const members = await projectMembersCollection();
    await members.updateOne({ userId: reviewer.userId }, { $set: { roles: ["viewer"] } });

    const stale = await findStaleReviewers(
      project._id,
      [reviewer.userId, still.userId],
      "internal_reviewer",
    );
    expect(stale).toEqual([reviewer.userId]);
  });

  /* --- Project defaults ------------------------------------------------- */

  it("stores project defaults once they validate", async () => {
    const internal = await addProjectMember(project, ["internal_reviewer"]);
    const client = await addProjectMember(project, ["client_reviewer"]);

    const updated = await updateProject(
      project._id,
      {
        defaultInternalReviewerIds: [internal.userId],
        defaultClientReviewerIds: [client.userId],
      },
      workspace.userId,
    );

    expect(updated.defaultInternalReviewerIds).toEqual([internal.userId]);
    expect(updated.defaultClientReviewerIds).toEqual([client.userId]);
  });

  it("refuses a default naming someone without the role", async () => {
    const creator = await addProjectMember(project, ["content_creator"]);

    await expect(
      updateProject(
        project._id,
        { defaultInternalReviewerIds: [creator.userId] },
        workspace.userId,
      ),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("de-duplicates a repeated name", async () => {
    const internal = await addProjectMember(project, ["internal_reviewer"]);

    const updated = await updateProject(
      project._id,
      { defaultInternalReviewerIds: [internal.userId, internal.userId] },
      workspace.userId,
    );

    expect(updated.defaultInternalReviewerIds).toEqual([internal.userId]);
  });
});
