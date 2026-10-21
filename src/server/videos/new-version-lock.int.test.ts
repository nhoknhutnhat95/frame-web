import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeProject,
  makeOwner,
  type TestOwner,
} from "@/test/helpers/db";
import { addProjectMember, makeVersion, makeVideo, type TestActor } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import type { ProjectDocument, VideoDocument } from "@/server/db/collections";
import { assertCanCreateVersionFrom } from "@/server/videos/version-service";
import { performTransition } from "@/server/workflow/workflow-service";
import { AppError } from "@/lib/errors";

/**
 * When a video will take another version.
 *
 * The interesting one is approved. A version the client signed off is a
 * finished deliverable; uploading over it would move the video on without
 * anybody deciding to start another round. Reopening is that decision, and it
 * costs an admin and a written reason — which is exactly the record you want
 * when work resumes on something already signed off.
 */

describe("uploading a new version", () => {
  let owner: TestOwner;
  let project: ProjectDocument;
  let creator: TestActor;
  let reviewer: TestActor;
  let client: TestActor;
  let video: VideoDocument;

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
    client = await addProjectMember(project, ["client_reviewer"]);

    video = await makeVideo(project, {
      createdBy: creator.userId,
      internalReviewerIds: [reviewer.userId],
      clientReviewerIds: [client.userId],
    });
  });

  const actorOf = (actor: TestActor) => ({
    userId: actor.userId,
    roles: actor.roles,
    isProjectAdmin: false,
  });

  /** Drives a fresh version to the given stage and returns it. */
  async function versionAt(stage: "draft" | "internal" | "changes" | "client" | "approved") {
    const version = await makeVersion(project, video, { uploadedBy: creator.userId });
    if (stage === "draft") return version;

    let current = await performTransition({
      video,
      version,
      action: "submit_internal",
      actor: actorOf(creator),
    });
    if (stage === "internal") return current.version;

    if (stage === "changes") {
      current = await performTransition({
        video,
        version: current.version,
        action: "internal_request_changes",
        actor: actorOf(reviewer),
        note: "Trim the opening",
      });
      return current.version;
    }

    current = await performTransition({
      video,
      version: current.version,
      action: "internal_approve",
      actor: actorOf(reviewer),
    });
    if (stage === "client") return current.version;

    current = await performTransition({
      video,
      version: current.version,
      action: "client_approve",
      actor: actorOf(client),
    });
    return current.version;
  }

  it("is allowed while the work is still the creator's or internal review's", async () => {
    // Internal review included: a version waiting there is replaced by the
    // next upload rather than holding it up (D143).
    for (const stage of ["draft", "internal", "changes"] as const) {
      await clearTestDatabase();
      owner = await makeOwner();
      project = await makeProject(owner.userId);
      creator = await addProjectMember(project, ["content_creator"]);
      reviewer = await addProjectMember(project, ["internal_reviewer"]);
      client = await addProjectMember(project, ["client_reviewer"]);
      video = await makeVideo(project, {
        createdBy: creator.userId,
        internalReviewerIds: [reviewer.userId],
        clientReviewerIds: [client.userId],
      });

      const version = await versionAt(stage);
      const fresh = { ...video, latestVersionNumber: version.versionNumber };
      await expect(assertCanCreateVersionFrom(fresh, version), stage).resolves.toBeUndefined();
    }
  });

  it("is refused while the client's decision is outstanding", async () => {
    const version = await versionAt("client");
    const fresh = { ...video, latestVersionNumber: version.versionNumber };

    await expect(assertCanCreateVersionFrom(fresh, version)).rejects.toBeInstanceOf(AppError);
  });

  it("is refused once the client has approved", async () => {
    const version = await versionAt("approved");
    const fresh = { ...video, latestVersionNumber: version.versionNumber };

    const error = await assertCanCreateVersionFrom(fresh, version).then(
      () => null,
      (caught: unknown) => caught as AppError,
    );

    expect(error).toBeInstanceOf(AppError);
    expect(error!.status).toBe(409);
    // The refusal has to name the way forward, or it is just a wall.
    expect(error!.message).toContain("mở lại");
  });

  it("is allowed again after an admin reopens it", async () => {
    const approved = await versionAt("approved");

    const reopened = await performTransition({
      video,
      version: approved,
      action: "reopen",
      actor: { userId: owner.userId, roles: ["project_admin"], isProjectAdmin: true },
      overrideReason: "Client asked for one more change after sign-off",
    });

    const fresh = { ...video, latestVersionNumber: reopened.version.versionNumber };
    await expect(assertCanCreateVersionFrom(fresh, reopened.version)).resolves.toBeUndefined();
  });
});
