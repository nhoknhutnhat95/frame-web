import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  countComments,
  ensureTestDatabase,
  makeOwner,
  makeProject,
  type TestOwner,
} from "@/test/helpers/db";
import {
  addProjectMember,
  makeVersion,
  makeVideo,
  reloadVersion,
  reloadVideo,
  type TestActor,
} from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  assetsCollection,
  commentsCollection,
  reviewDecisionsCollection,
  reviewRequestsCollection,
  type ProjectDocument,
  type VideoDocument,
} from "@/server/db/collections";
import { deleteNewestVersion } from "@/server/videos/version-deletion";
import {
  allocateVersionNumber,
  listDeletedVersions,
  listVersions,
} from "@/server/videos/version-service";
import { AppError } from "@/lib/errors";

/**
 * Taking a version back off a card.
 *
 * The bug these hold shut: a rejected v1 with a page of comments on it, a v2
 * uploaded to answer them, and a delete of that v2 that took the whole card —
 * comments, decisions and all — because delete had only ever meant the card.
 */
describe("deleting a version", () => {
  let owner: TestOwner;
  let project: ProjectDocument;
  let creator: TestActor;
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
    video = await makeVideo(project, { createdBy: creator.userId });
  });

  /** A reviewer's words about a version, which is the thing worth not losing. */
  async function commentOn(assetId: ObjectId, body: string): Promise<void> {
    const comments = await commentsCollection();
    const now = new Date();
    await comments.insertOne({
      _id: new ObjectId(),
      projectId: project._id,
      assetId,
      author: { type: "user", userId: owner.userId },
      body,
      timeMs: 0,
      visibility: "project",
      audience: "internal",
      status: "open",
      annotation: null,
      createdAt: now,
      updatedAt: now,
      editedAt: null,
      resolvedAt: null,
      resolvedBy: null,
    });
  }

  /** Records what a stage concluded about a version, the way a decision does. */
  async function decide(
    version: { _id: ObjectId; versionNumber: number },
    stage: "internal" | "client",
    decision: "approved" | "changes_requested",
  ): Promise<void> {
    const decisions = await reviewDecisionsCollection();
    await decisions.insertOne({
      _id: new ObjectId(),
      projectId: project._id,
      videoId: video._id,
      assetId: version._id,
      versionNumber: version.versionNumber,
      stage,
      decision,
      note: null,
      decisionSource: "user",
      decidedBy: owner.userId,
      idempotencyKey: new ObjectId().toHexString(),
      scheduledDueAt: null,
      createdAt: new Date(),
    });
  }

  it("takes the newest version and leaves the one below it whole", async () => {
    const v1 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    await commentOn(v1._id, "The second half drags");
    await decide(v1, "client", "changes_requested");

    const v2 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
    });
    await commentOn(v2._id, "Better, but the title card is late");

    const result = await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    expect(result.removed._id).toEqual(v2._id);
    expect(result.current._id).toEqual(v1._id);

    // The whole point: the earlier version and everything written about it.
    const stillThere = await reloadVersion(v1._id);
    expect(stillThere.status).not.toBe("deleted");
    expect(await countComments(v1._id)).toBe(1);

    // And the card is standing on it again.
    const card = await reloadVideo(video._id);
    expect(card.currentAssetId).toEqual(v1._id);
    expect(card.lifecycleStatus).toBe("active");

    // The version that went is marked, not erased — the same soft delete a
    // cancelled upload gets.
    expect((await reloadVersion(v2._id)).status).toBe("deleted");
  });

  it("gives the version below its own status back, not `superseded`", async () => {
    const v1 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      // What uploading v2 did to it.
      workflowStatus: "superseded",
    });
    await decide(v1, "client", "changes_requested");
    await makeVersion(project, await reloadVideo(video._id), { uploadedBy: creator.userId });

    await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    // Left as `superseded` it would be a current version nothing can be done
    // with: no new version, no submission, no way forward at all.
    const restored = await reloadVersion(v1._id);
    expect(restored.workflowStatus).toBe("client_changes_requested");
    expect(restored.workflowRevision).toBe(1);
  });

  it("tells internal changes from client changes", async () => {
    const v1 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    await decide(v1, "internal", "changes_requested");
    await makeVersion(project, await reloadVideo(video._id), { uploadedBy: creator.userId });

    await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    expect((await reloadVersion(v1._id)).workflowStatus).toBe("internal_changes_requested");
  });

  it("calls a version that was never sent a draft", async () => {
    // Its processing failed, so uploading it sent it nowhere.
    const v1 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    await makeVersion(project, await reloadVideo(video._id), { uploadedBy: creator.userId });

    await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    expect((await reloadVersion(v1._id)).workflowStatus).toBe("draft");
  });

  it("puts a version still waiting on internal review back in front of it", async () => {
    // v2 replaced v1 in internal review (D143); deleting v2 undoes that. As a
    // draft, v1 would be stuck: nothing sends a draft on by hand any more.
    const v1 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    // Sent four days ago, so its first three days ran out while v2 stood in
    // its place.
    const sentAt = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
    const assets = await assetsCollection();
    await assets.updateOne(
      { _id: v1._id },
      { $set: { internalSubmittedAt: sentAt, internalTimeoutHours: 72 } },
    );
    await makeVersion(project, await reloadVideo(video._id), { uploadedBy: creator.userId });

    const before = Date.now();
    const { current } = await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    const restored = await reloadVersion(v1._id);
    expect(restored.workflowStatus).toBe("pending_internal_review");
    // A fresh three days. Kept, the old clock would hand it to the client on
    // the worker's next pass, without anybody having looked at it.
    expect(restored.internalSubmittedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(restored.internalTimeoutHours).toBe(72);
    // And the reply says what the card is standing on now.
    expect(current.workflowStatus).toBe("pending_internal_review");
    expect(current.internalSubmittedAt!.getTime()).toBe(restored.internalSubmittedAt!.getTime());
  });

  it("leaves the clock alone on a version that is not going back into review", async () => {
    const sentAt = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
    const v1 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    const assets = await assetsCollection();
    await assets.updateOne({ _id: v1._id }, { $set: { internalSubmittedAt: sentAt } });
    await decide(v1, "internal", "changes_requested");
    await makeVersion(project, await reloadVideo(video._id), { uploadedBy: creator.userId });

    await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    const restored = await reloadVersion(v1._id);
    expect(restored.workflowStatus).toBe("internal_changes_requested");
    expect(restored.internalSubmittedAt!.getTime()).toBe(sentAt.getTime());
  });

  it("refuses when there is nothing underneath", async () => {
    await makeVersion(project, await reloadVideo(video._id), { uploadedBy: creator.userId });

    // Deleting the only version is deleting the asset, and that is a different
    // decision with a different confirmation on it.
    await expect(deleteNewestVersion(await reloadVideo(video._id), creator.userId)).rejects.toThrow(
      /phiên bản duy nhất/i,
    );
  });

  it("refuses when somebody uploaded while the page was open", async () => {
    const v1 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    const v2 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
    });
    await makeVersion(project, await reloadVideo(video._id), { uploadedBy: creator.userId });

    // The reader was looking at v2 and pressed delete on it; v3 arrived in
    // between. Deleting v3 would remove work nobody on this page had seen.
    await expect(
      deleteNewestVersion(await reloadVideo(video._id), creator.userId, v2._id.toHexString()),
    ).rejects.toThrow(/đang ở v3/i);

    expect((await reloadVersion(v2._id)).status).not.toBe("deleted");
    expect(await reloadVideo(video._id).then((card) => card.currentAssetId)).not.toEqual(v1._id);
  });

  it("lets one of two simultaneous deletes through, and only one", async () => {
    await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    const v2 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    await makeVersion(project, await reloadVideo(video._id), { uploadedBy: creator.userId });

    // Both read the line before either writes to it, which is the race the
    // conditional update exists for. Three versions, so that the loser cannot
    // be turned away by the "only version" guard instead.
    const card = await reloadVideo(video._id);
    const outcomes = await Promise.allSettled([
      deleteNewestVersion(card, creator.userId),
      deleteNewestVersion(card, creator.userId),
    ]);

    // The loser is told. Left to believe it worked, it would report a version
    // removed that somebody else removed, on a card it never touched.
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["fulfilled", "rejected"]);
    const loser = outcomes.find((outcome) => outcome.status === "rejected");
    expect((loser as PromiseRejectedResult).reason).toBeInstanceOf(AppError);

    // One version went, not two.
    expect((await reloadVersion(v2._id)).status).not.toBe("deleted");
    expect((await reloadVideo(video._id)).currentAssetId).toEqual(v2._id);
  });

  it("cancels a client review the deleted version was sitting in", async () => {
    await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    const v2 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "pending_client_review",
    });

    const requests = await reviewRequestsCollection();
    const requestId = new ObjectId();
    const now = new Date();
    await requests.insertOne({
      _id: requestId,
      projectId: project._id,
      videoId: video._id,
      assetId: v2._id,
      requestNumber: 1,
      timeoutHours: 48,
      status: "pending",
      requestedBy: creator.userId,
      submittedAt: now,
      dueAt: new Date(now.getTime() + 48 * 3600 * 1000),
      firstClientResponseAt: null,
      completedAt: null,
      autoApprovedAt: null,
      cancelledBy: null,
      cancelledAt: null,
      cancellationReason: null,
      workflowRevisionAtSubmit: 0,
      createdAt: now,
      updatedAt: now,
    });
    const assets = await assetsCollection();
    await assets.updateOne({ _id: v2._id }, { $set: { activeClientReviewRequestId: requestId } });

    await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    // Left pending it would keep counting down towards auto-approving a file
    // that is not there any more.
    const request = await requests.findOne({ _id: requestId });
    expect(request?.status).toBe("cancelled");
  });

  it("does not hand the deleted version's number to the next upload", async () => {
    await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    await makeVersion(project, await reloadVideo(video._id), { uploadedBy: creator.userId });

    await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    // v2 was announced and reviewed under that name. A different file wearing
    // it later would make every record of the first one ambiguous.
    expect(await allocateVersionNumber(video._id)).toBe(3);
  });

  it("keeps a deleted version in the history, by its number and when it went", async () => {
    await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    const v2 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
    });

    await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    // v1 then v3 would read as a mistake; v2 marked deleted is what happened.
    const deleted = await listDeletedVersions(video._id, { clientOnly: false });
    expect(deleted.map((row) => row.versionNumber)).toEqual([2]);
    expect(deleted[0]._id.equals(v2._id)).toBe(true);
    expect(deleted[0].deletedAt).toBeInstanceOf(Date);
    // Only what remains can be opened.
    expect((await listVersions(video._id)).map((row) => row.versionNumber)).toEqual([1]);
  });

  it("tells a client of a deleted version only if it had reached them", async () => {
    const assets = await assetsCollection();
    const handOver = (id: ObjectId) =>
      assets.updateOne({ _id: id }, { $set: { clientSubmittedAt: new Date() } });

    const v1 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "superseded",
    });
    await handOver(v1._id);
    // v2 never left the team, and went.
    await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "pending_internal_review",
    });
    await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    expect(await listDeletedVersions(video._id, { clientOnly: true })).toEqual([]);

    // v3 was in front of them, and went too.
    const v3 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus: "pending_client_review",
    });
    await handOver(v3._id);
    await deleteNewestVersion(await reloadVideo(video._id), creator.userId);

    const told = await listDeletedVersions(video._id, { clientOnly: true });
    expect(told.map((row) => row.versionNumber)).toEqual([3]);
    const team = await listDeletedVersions(video._id, { clientOnly: false });
    expect(team.map((row) => row.versionNumber)).toEqual([3, 2]);
  });
});
