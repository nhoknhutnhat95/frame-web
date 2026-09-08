import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeProject,
  makeOwner,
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
import { assetsCollection } from "@/server/db/collections";
import {
  notificationsCollection,
  videosCollection,
  reviewDecisionsCollection,
  reviewRequestsCollection,
  type ProjectDocument,
  type VideoDocument,
} from "@/server/db/collections";
import { performTransition } from "@/server/workflow/workflow-service";
import { getActiveRequest } from "@/server/workflow/review-request-service";
import { INTERNAL_REVIEW_TIMEOUT_HOURS } from "@/server/workflow/transition-policy";
import type { ClientReviewRequestType } from "@/server/db/collections";
import { recordClientResponse } from "@/server/workflow/client-response";
import { getWorkerHealth, runDeadlinePass } from "@/server/workers/review-deadline-worker";

/**
 * The deadline worker against a real database.
 *
 * These cover the behaviour that only shows up over time: catching up after
 * downtime, not auto-approving something the client already answered, and
 * staying idempotent when it runs twice.
 */

describe("review deadline worker", () => {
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

  /** Drives a fresh version all the way to client review. */
  async function inClientReview(requestType: "standard" | "urgent" = "urgent") {
    const version = await makeVersion(project, video, { uploadedBy: creator.userId });
    const submitted = await performTransition({
      video,
      version,
      action: "submit_internal",
      actor: actorOf(creator),
      clientReviewType: requestType,
    });
    const approved = await performTransition({
      video,
      version: submitted.version,
      action: "internal_approve",
      actor: actorOf(reviewer),
    });
    return approved.version;
  }

  /**
   * A version in internal review, submitted this many hours ago.
   *
   * The hours are the dial: a pace decides how long the review gets, so the
   * same age is late for one and perfectly fine for the other.
   */
  async function inInternalReview(
    hoursAgo: number,
    pace: ClientReviewRequestType = "standard",
    /**
     * Which card it goes on. Its own when two are wanted at once: a version
     * number is unique per card, so two of them cannot both be v1.
     */
    onVideo: VideoDocument = video,
  ) {
    const version = await makeVersion(project, onVideo, { uploadedBy: creator.userId });
    const submitted = await performTransition({
      video: onVideo,
      version,
      action: "submit_internal",
      actor: actorOf(creator),
      clientReviewType: pace,
    });

    const assets = await assetsCollection();
    await assets.updateOne(
      { _id: submitted.version._id },
      { $set: { internalSubmittedAt: new Date(Date.now() - hoursAgo * 60 * 60 * 1000) } },
    );
    return reloadVersion(submitted.version._id);
  }

  /** A version sitting in internal review, submitted long enough ago to be late. */
  async function inOverdueInternalReview() {
    return inInternalReview(INTERNAL_REVIEW_TIMEOUT_HOURS.standard + 1);
  }

  /** Moves a request's deadline into the past and returns the updated row. */
  async function makeOverdue(assetId: Parameters<typeof reloadVersion>[0], msPast = 60_000) {
    const requests = await reviewRequestsCollection();
    const request = await getActiveRequest(assetId);
    const updated = await requests.findOneAndUpdate(
      { _id: request!._id },
      { $set: { dueAt: new Date(Date.now() - msPast) } },
      { returnDocument: "after" },
    );
    return updated!;
  }

  it("auto-approves an overdue request and records the lag", async () => {
    const version = await inClientReview();
    const request = await makeOverdue(version._id, 90_000);

    const result = await runDeadlinePass();

    expect(result.scanned).toBe(1);
    expect(result.autoApproved).toBe(1);
    expect(result.failed).toBe(0);
    expect(result.maxDelayMs).toBeGreaterThan(80_000);

    const final = await reloadVersion(version._id);
    expect(final.workflowStatus).toBe("approved");

    const decisions = await reviewDecisionsCollection();
    const decision = await decisions.findOne({ assetId: version._id, decision: "auto_approved" });
    expect(decision?.decisionSource).toBe("system");
    expect(decision?.scheduledDueAt?.getTime()).toBe(request.dueAt.getTime());
  });

  it("does nothing on a second pass", async () => {
    const version = await inClientReview();
    await makeOverdue(version._id);

    await runDeadlinePass();
    const second = await runDeadlinePass();

    expect(second.scanned).toBe(0);
    expect(second.autoApproved).toBe(0);

    const decisions = await reviewDecisionsCollection();
    expect(
      await decisions.countDocuments({ assetId: version._id, decision: "auto_approved" }),
    ).toBe(1);
  });

  it("catches up on a request that fell due while it was not running", async () => {
    const version = await inClientReview("standard");
    // Two days past due: the worker works from stored deadlines, so downtime
    // simply means it is handled on the next pass.
    await makeOverdue(version._id, 2 * 24 * 60 * 60 * 1000);

    const result = await runDeadlinePass();
    expect(result.autoApproved).toBe(1);

    const final = await reloadVersion(version._id);
    expect(final.workflowStatus).toBe("approved");
  });

  it("leaves a request alone once the client has responded", async () => {
    const version = await inClientReview();

    // The client comments, which flips the request to responded.
    const responded = await recordClientResponse(version._id, client.userId);
    expect(responded).toBe(true);

    await makeOverdue(version._id);
    const result = await runDeadlinePass();

    // It is no longer pending, so it is not even scanned.
    expect(result.autoApproved).toBe(0);

    const final = await reloadVersion(version._id);
    expect(final.workflowStatus).toBe("pending_client_review");
  });

  it("ignores a client reviewer the video is not assigned to", async () => {
    const version = await inClientReview();

    // Holds the client role on the project, but is not named on this video.
    const bystander = await addProjectMember(project, ["client_reviewer"]);
    expect(await recordClientResponse(version._id, bystander.userId)).toBe(false);

    await makeOverdue(version._id);
    const result = await runDeadlinePass();

    // The clock never stopped, so the deadline still applies.
    expect(result.autoApproved).toBe(1);
    expect((await reloadVersion(version._id)).workflowStatus).toBe("approved");
  });

  it("reminds the client reviewers when the video names nobody", async () => {
    // A reminder is the one notification that a mute cannot suppress, so a
    // client hearing nothing before an automatic approval is the worst shape
    // this bug took. The video naming nobody is the default state.
    const version = await inClientReview("standard");
    const videos = await videosCollection();
    await videos.updateOne({ _id: video._id }, { $set: { clientReviewerIds: [] } });

    // Old enough for the reminder, not old enough for the deadline.
    const requests = await reviewRequestsCollection();
    await requests.updateOne(
      { assetId: version._id, status: "pending" },
      { $set: { submittedAt: new Date(Date.now() - 21 * 60 * 60 * 1000) } },
    );

    const result = await runDeadlinePass();

    expect(result.remindersSent).toBeGreaterThan(0);
    expect(result.autoApproved).toBe(0);
    const notifications = await notificationsCollection();
    expect(
      await notifications.findOne({
        recipientId: client.userId,
        type: "review.deadline_reminder",
      }),
    ).not.toBeNull();
  });

  it("records the client response as activity and notifies the team once", async () => {
    const version = await inClientReview();

    await recordClientResponse(version._id, client.userId);
    // A second comment must not repeat the notification.
    await recordClientResponse(version._id, client.userId);

    const notifications = await notificationsCollection();
    const count = await notifications.countDocuments({
      assetId: version._id,
      type: "review.client_comment",
    });
    // One per internal recipient, and no duplicates from the second call.
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(2);
  });

  it("does not touch a request that is not yet due", async () => {
    const version = await inClientReview("standard");
    const result = await runDeadlinePass();

    expect(result.autoApproved).toBe(0);

    const final = await reloadVersion(version._id);
    expect(final.workflowStatus).toBe("pending_client_review");
  });

  it("closes a request whose version has moved on without it", async () => {
    const version = await inClientReview();

    // The client decides, which completes the request...
    await performTransition({
      video,
      version,
      action: "client_approve",
      actor: actorOf(client),
    });

    // ...but simulate a stale pending request left behind by a partial failure.
    const requests = await reviewRequestsCollection();
    await requests.updateOne(
      { assetId: version._id },
      { $set: { status: "pending", dueAt: new Date(Date.now() - 60_000) } },
    );

    const result = await runDeadlinePass();

    // The version is already approved, so it must be reconciled, never
    // "auto-approved" a second time.
    const decisions = await reviewDecisionsCollection();
    expect(
      await decisions.countDocuments({ assetId: version._id, decision: "auto_approved" }),
    ).toBe(0);
    expect(result.reconciled + result.skipped).toBeGreaterThan(0);

    const closed = await requests.findOne({ assetId: version._id });
    expect(closed?.status).not.toBe("pending");
  });

  it("writes a heartbeat that the health endpoint can read", async () => {
    await runDeadlinePass();

    const health = await getWorkerHealth();
    expect(health.status).toBe("ok");
    expect(health.lastRunAt).not.toBeNull();
  });

  it("reports a stale worker when the heartbeat is old", async () => {
    await runDeadlinePass();

    // Ask as if ten minutes had passed with no further run.
    const future = new Date(Date.now() + 10 * 60 * 1000);
    const health = await getWorkerHealth(5 * 60 * 1000, future);
    expect(health.status).toBe("stale");
  });

  it("sets approvedAssetId to the version it actually approved", async () => {
    const version = await inClientReview();
    await makeOverdue(version._id);
    await runDeadlinePass();

    const updated = await reloadVideo(video._id);
    expect(updated.approvedAssetId?.toHexString()).toBe(version._id.toHexString());
  });

  describe("an internal review that runs out of time", () => {
    it("is approved and handed to the client", async () => {
      const version = await inOverdueInternalReview();
      const result = await runDeadlinePass();

      expect(result.internalAutoApproved).toBe(1);

      const after = await reloadVersion(version._id);
      expect(after.workflowStatus).toBe("pending_client_review");
      // Nobody decided it, and the record says so rather than naming somebody.
      expect(after.internalApprovedBy).toBeNull();
      expect(after.internalApprovedAt).not.toBeNull();

      // The client's own clock starts, which is what internal approval does.
      expect(await getActiveRequest(version._id)).not.toBeNull();
    });

    it("does nothing on a second pass", async () => {
      await inOverdueInternalReview();
      await runDeadlinePass();
      const second = await runDeadlinePass();

      // The claim is the conditional update: the version has moved on, so it no
      // longer matches the status the worker read it at.
      expect(second.internalAutoApproved).toBe(0);
    });

    /**
     * The whole point of shortening this stage: at six hours old the urgent one
     * is late and the standard one has most of a day left, and one sweep has to
     * tell them apart. The sweep runs a single query with one cutoff, so this
     * is also what proves that query does not simply take everything it finds.
     */
    it("tells two paces of the same age apart", async () => {
      const otherCard = await makeVideo(project, {
        createdBy: creator.userId,
        internalReviewerIds: [reviewer.userId],
        clientReviewerIds: [client.userId],
      });

      const urgent = await inInternalReview(6, "urgent");
      const standard = await inInternalReview(6, "standard", otherCard);

      const result = await runDeadlinePass();

      expect(result.internalAutoApproved).toBe(1);
      expect((await reloadVersion(urgent._id)).workflowStatus).toBe("pending_client_review");
      expect((await reloadVersion(standard._id)).workflowStatus).toBe("pending_internal_review");
    });

    it("gives an urgent review its five hours before taking it", async () => {
      await inInternalReview(4, "urgent");

      const result = await runDeadlinePass();
      expect(result.internalAutoApproved).toBe(0);
    });

    /**
     * The lag is what the health check watches, so it measures the worker being
     * late rather than the review being urgent. Against a flat day it would
     * read as nineteen hours early on every urgent version it took.
     */
    it("measures its own lag against the deadline that version was given", async () => {
      await inInternalReview(6, "urgent");

      const result = await runDeadlinePass();

      // Six hours old on a five hour deadline: one hour late, not nineteen
      // hours early.
      expect(result.maxDelayMs).toBeGreaterThan(0.9 * 60 * 60 * 1000);
      expect(result.maxDelayMs).toBeLessThan(1.1 * 60 * 60 * 1000);
    });

    it("leaves one alone that a reviewer has already decided", async () => {
      const version = await inOverdueInternalReview();
      await performTransition({
        video,
        version,
        action: "internal_request_changes",
        actor: actorOf(reviewer),
        note: "Trim the opening",
      });

      const result = await runDeadlinePass();
      expect(result.internalAutoApproved).toBe(0);
      expect((await reloadVersion(version._id)).workflowStatus).toBe("internal_changes_requested");
    });
  });
});
