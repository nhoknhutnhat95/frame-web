import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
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
import {
  activityLogsCollection,
  notificationsCollection,
  reviewDecisionsCollection,
  reviewRequestsCollection,
  type ProjectDocument,
  type VideoDocument,
} from "@/server/db/collections";
import { autoApproveExpiredRequest, performTransition } from "@/server/workflow/workflow-service";
import { getActiveRequest, markClientResponded } from "@/server/workflow/review-request-service";
import { AppError } from "@/lib/errors";
import type { ProjectRole } from "@/server/db/collections";

/**
 * The two-stage workflow, end to end against a real MongoDB.
 *
 * These are the tests that hold the product rules: who may decide at each
 * stage, no skipping internal review, exact deadlines, and exactly-once
 * auto-approval.
 */

describe("approval workflow", () => {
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

  async function submitted(requestType: "standard" | "urgent" = "standard") {
    const version = await makeVersion(project, video, { uploadedBy: creator.userId });
    const result = await performTransition({
      video,
      version,
      action: "submit_internal",
      actor: actorOf(creator),
      clientReviewType: requestType,
    });
    return result.version;
  }

  async function inClientReview(requestType: "standard" | "urgent" = "standard") {
    const version = await submitted(requestType);
    const result = await performTransition({
      video,
      version,
      action: "internal_approve",
      actor: actorOf(reviewer),
    });
    return result.version;
  }

  /* --- Internal stage --------------------------------------------------- */

  it("moves a draft into internal review when the creator submits", async () => {
    const version = await submitted();
    expect(version.workflowStatus).toBe("pending_internal_review");
    expect(version.internalSubmittedAt).not.toBeNull();
    expect(version.workflowRevision).toBe(1);
  });

  /**
   * A video that names nobody is open to anyone holding the role, which is the
   * state every video is in until somebody sets reviewers. The notifications
   * were addressed to the list itself, and an empty list is nobody: on those
   * projects a submission told the reviewers nothing at all.
   */
  it("tells the internal reviewers when the video names nobody", async () => {
    const openVideo = await makeVideo(project, {
      createdBy: creator.userId,
      internalReviewerIds: [],
      clientReviewerIds: [],
    });
    const draft = await makeVersion(project, openVideo, { uploadedBy: creator.userId });
    await performTransition({
      video: openVideo,
      version: draft,
      action: "submit_internal",
      actor: actorOf(creator),
      clientReviewType: "standard",
    });

    const notifications = await notificationsCollection();
    expect(
      await notifications.findOne({
        recipientId: reviewer.userId,
        assetId: draft._id,
        type: "version.submitted_internal",
      }),
    ).not.toBeNull();

    // Whoever cannot act at this stage is still not told about it.
    expect(
      await notifications.findOne({ recipientId: client.userId, assetId: draft._id }),
    ).toBeNull();
  });

  it("tells the client reviewers when the video names nobody", async () => {
    const openVideo = await makeVideo(project, {
      createdBy: creator.userId,
      internalReviewerIds: [],
      clientReviewerIds: [],
    });
    const draft = await makeVersion(project, openVideo, { uploadedBy: creator.userId });
    const sent = await performTransition({
      video: openVideo,
      version: draft,
      action: "submit_internal",
      actor: actorOf(creator),
      clientReviewType: "standard",
    });
    await performTransition({
      video: openVideo,
      version: sent.version,
      action: "internal_approve",
      actor: actorOf(reviewer),
    });

    const notifications = await notificationsCollection();
    expect(
      await notifications.findOne({
        recipientId: client.userId,
        assetId: draft._id,
        type: "review.sent_to_client",
      }),
    ).not.toBeNull();
  });

  it("still tells only the reviewer the video names", async () => {
    // Naming somebody narrows the field, which is the whole point of naming
    // them; the fallback above must not undo that.
    const other = await addProjectMember(project, ["internal_reviewer"]);
    const version = await submitted();

    const notifications = await notificationsCollection();
    expect(
      await notifications.findOne({
        recipientId: reviewer.userId,
        assetId: version._id,
        type: "version.submitted_internal",
      }),
    ).not.toBeNull();
    expect(
      await notifications.findOne({ recipientId: other.userId, assetId: version._id }),
    ).toBeNull();
  });

  it("lets the uploader decide on their own version when they hold the reviewer role", async () => {
    // A small team, which is the case the old two-person rule left stranded:
    // one person uploads the work and is the named internal reviewer for it.
    const soloVideo = await makeVideo(project, {
      createdBy: creator.userId,
      internalReviewerIds: [creator.userId],
      clientReviewerIds: [client.userId],
    });
    const draft = await makeVersion(project, soloVideo, { uploadedBy: creator.userId });
    const alsoReviewer = {
      userId: creator.userId,
      roles: ["content_creator", "internal_reviewer"] as ProjectRole[],
      isProjectAdmin: false,
    };

    const sent = await performTransition({
      video: soloVideo,
      version: draft,
      action: "submit_internal",
      actor: alsoReviewer,
      clientReviewType: "standard",
    });

    const result = await performTransition({
      video: soloVideo,
      version: sent.version,
      action: "internal_approve",
      actor: alsoReviewer,
    });

    expect(result.newStatus).toBe("pending_client_review");

    // Recorded as theirs, and as a decision somebody made rather than one the
    // deadline worker made for them.
    const decisions = await reviewDecisionsCollection();
    const decision = await decisions.findOne({ assetId: draft._id, stage: "internal" });
    expect(decision?.decision).toBe("approved");
    expect(decision?.decidedBy).toBe(creator.userId);
    expect(decision?.decisionSource).toBe("user");
  });

  it("still refuses the uploader who holds no reviewing role", async () => {
    // What carries the weight now that the two-person rule is gone: deciding
    // belongs to the reviewer, and a creator was never one.
    const version = await submitted();
    await expect(
      performTransition({
        video,
        version,
        action: "internal_approve",
        actor: actorOf(creator),
      }),
    ).rejects.toMatchObject({ status: 403 });

    const unchanged = await reloadVersion(version._id);
    expect(unchanged.workflowStatus).toBe("pending_internal_review");
  });

  it("lets a workspace admin decide on their own upload, as an override", async () => {
    const version = await submitted();
    const result = await performTransition({
      video,
      version,
      action: "internal_approve",
      actor: { userId: creator.userId, roles: [], isProjectAdmin: true },
      overrideReason: "The reviewer is on leave and the client is waiting",
    });

    expect(result.newStatus).toBe("pending_client_review");
  });

  it("lets a different internal reviewer request changes", async () => {
    const version = await submitted();
    const result = await performTransition({
      video,
      version,
      action: "internal_request_changes",
      actor: actorOf(reviewer),
      note: "Trim the intro",
    });

    expect(result.newStatus).toBe("internal_changes_requested");

    const decisions = await reviewDecisionsCollection();
    const decision = await decisions.findOne({ assetId: version._id, stage: "internal" });
    expect(decision?.decision).toBe("changes_requested");
    expect(decision?.note).toBe("Trim the intro");
    expect(decision?.decisionSource).toBe("user");
  });

  it("blocks a client decision before internal review has passed", async () => {
    const version = await submitted();
    await expect(
      performTransition({
        video,
        version,
        action: "client_approve",
        actor: actorOf(client),
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  /* --- Client stage ------------------------------------------------------ */

  it("creates a client review request when internal review passes", async () => {
    const version = await inClientReview("standard");
    expect(version.workflowStatus).toBe("pending_client_review");

    const request = await getActiveRequest(version._id);
    expect(request).not.toBeNull();
    expect(request!.status).toBe("pending");
    expect(request!.requestType).toBe("standard");
    expect(request!.timeoutHours).toBe(24);

    // The deadline is exactly 24 hours after the hand-off.
    const elapsed = request!.dueAt.getTime() - request!.submittedAt.getTime();
    expect(elapsed).toBe(24 * 60 * 60 * 1000);
  });

  it("uses a 5 hour deadline for an urgent request", async () => {
    const version = await inClientReview("urgent");
    const request = await getActiveRequest(version._id);

    expect(request!.requestType).toBe("urgent");
    expect(request!.timeoutHours).toBe(5);
    expect(request!.dueAt.getTime() - request!.submittedAt.getTime()).toBe(5 * 60 * 60 * 1000);
  });

  it("records the approved version when the client approves", async () => {
    const version = await inClientReview();
    const result = await performTransition({
      video,
      version,
      action: "client_approve",
      actor: actorOf(client),
    });

    expect(result.newStatus).toBe("approved");

    const updatedVideo = await reloadVideo(video._id);
    expect(updatedVideo.approvedAssetId?.toHexString()).toBe(version._id.toHexString());

    const request = await getActiveRequest(version._id);
    expect(request).toBeNull(); // completed, so no longer active

    const requests = await reviewRequestsCollection();
    const closed = await requests.findOne({ assetId: version._id });
    expect(closed?.status).toBe("approved");
  });

  it("sends a version back for rework when the client requests changes", async () => {
    const version = await inClientReview();
    const result = await performTransition({
      video,
      version,
      action: "client_request_changes",
      actor: actorOf(client),
      note: "The logo is still too late",
    });

    expect(result.newStatus).toBe("client_changes_requested");

    // A reworked version must re-enter internal review, never go straight back.
    const v2 = await makeVersion(project, video, {
      uploadedBy: creator.userId,
      versionNumber: 2,
      basedOnAssetId: version._id,
    });

    await expect(
      performTransition({
        video: await reloadVideo(video._id),
        version: v2,
        action: "internal_approve",
        actor: actorOf(reviewer),
      }),
    ).rejects.toBeInstanceOf(AppError);

    const submitted = await performTransition({
      video: await reloadVideo(video._id),
      version: v2,
      action: "submit_internal",
      actor: actorOf(creator),
    });
    expect(submitted.newStatus).toBe("pending_internal_review");
  });

  /* --- Concurrency ------------------------------------------------------- */

  it("lets only one of two concurrent decisions win", async () => {
    const version = await inClientReview();
    const secondClient = await addProjectMember(project, ["client_reviewer"]);

    const results = await Promise.allSettled([
      performTransition({
        video,
        version,
        action: "client_approve",
        actor: actorOf(client),
      }),
      performTransition({
        video,
        version,
        action: "client_request_changes",
        actor: actorOf(secondClient),
      }),
    ]);

    const fulfilled = results.filter((entry) => entry.status === "fulfilled");
    expect(fulfilled).toHaveLength(1);

    // The version cannot be both approved and changes-requested.
    const final = await reloadVersion(version._id);
    expect(["approved", "client_changes_requested"]).toContain(final.workflowStatus);
    expect(final.workflowRevision).toBe(version.workflowRevision + 1);
  });

  it("rejects a decision made against a stale revision", async () => {
    const version = await inClientReview();

    await performTransition({
      video,
      version,
      action: "client_approve",
      actor: actorOf(client),
    });

    // Someone still holding the old screen tries to act.
    await expect(
      performTransition({
        video,
        version,
        action: "client_request_changes",
        actor: actorOf(client),
        expectedRevision: version.workflowRevision,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  /* --- Auto-approval ----------------------------------------------------- */

  it("auto-approves a request that passed its deadline with no response", async () => {
    const version = await inClientReview("urgent");
    const request = await getActiveRequest(version._id);

    // Move the deadline into the past rather than waiting five hours.
    const requests = await reviewRequestsCollection();
    const past = new Date(Date.now() - 60_000);
    await requests.updateOne({ _id: request!._id }, { $set: { dueAt: past } });

    const outcome = await autoApproveExpiredRequest(request!._id, version._id, new Date());
    expect(outcome.approved).toBe(true);

    const final = await reloadVersion(version._id);
    expect(final.workflowStatus).toBe("approved");
    // Auto-approval must not invent a person.
    expect(final.clientApprovedBy).toBeNull();

    const updatedVideo = await reloadVideo(video._id);
    expect(updatedVideo.approvedAssetId?.toHexString()).toBe(version._id.toHexString());

    const decisions = await reviewDecisionsCollection();
    const decision = await decisions.findOne({ assetId: version._id, stage: "client" });
    expect(decision?.decision).toBe("auto_approved");
    expect(decision?.decisionSource).toBe("system");
    expect(decision?.decidedBy).toBeNull();
    expect(decision?.scheduledDueAt?.getTime()).toBe(past.getTime());
  });

  it("auto-approves exactly once when the worker runs twice", async () => {
    const version = await inClientReview("urgent");
    const request = await getActiveRequest(version._id);
    const requests = await reviewRequestsCollection();
    await requests.updateOne(
      { _id: request!._id },
      { $set: { dueAt: new Date(Date.now() - 60_000) } },
    );

    const first = await autoApproveExpiredRequest(request!._id, version._id, new Date());
    const second = await autoApproveExpiredRequest(request!._id, version._id, new Date());

    expect(first.approved).toBe(true);
    expect(second.approved).toBe(false);

    const decisions = await reviewDecisionsCollection();
    expect(
      await decisions.countDocuments({ assetId: version._id, decision: "auto_approved" }),
    ).toBe(1);

    const activity = await activityLogsCollection();
    expect(
      await activity.countDocuments({ assetId: version._id, action: "review.auto_approved" }),
    ).toBe(1);

    const notifications = await notificationsCollection();
    const autoNotifications = await notifications.countDocuments({
      assetId: version._id,
      type: "review.auto_approved",
    });
    // One per recipient, and never a second round on the repeat run.
    expect(autoNotifications).toBeGreaterThan(0);
    expect(autoNotifications).toBeLessThanOrEqual(3);
  });

  it("does not auto-approve once the client has responded", async () => {
    const version = await inClientReview("urgent");
    const request = await getActiveRequest(version._id);

    // The client comments before the deadline, which stops the clock.
    const responded = await markClientResponded(request!._id, new Date());
    expect(responded).toBe(true);

    const requests = await reviewRequestsCollection();
    await requests.updateOne(
      { _id: request!._id },
      { $set: { dueAt: new Date(Date.now() - 60_000) } },
    );

    const outcome = await autoApproveExpiredRequest(request!._id, version._id, new Date());
    expect(outcome.approved).toBe(false);

    const final = await reloadVersion(version._id);
    expect(final.workflowStatus).toBe("pending_client_review");
  });

  it("still allows a manual decision after the client has responded", async () => {
    const version = await inClientReview();
    const request = await getActiveRequest(version._id);
    await markClientResponded(request!._id, new Date());

    const result = await performTransition({
      video,
      version: await reloadVersion(version._id),
      action: "client_approve",
      actor: actorOf(client),
    });

    expect(result.newStatus).toBe("approved");

    const requests = await reviewRequestsCollection();
    const closed = await requests.findOne({ _id: request!._id });
    expect(closed?.status).toBe("approved");
    expect(closed?.firstClientResponseAt).not.toBeNull();
  });

  it("marks a response only once, so a second comment does not reset it", async () => {
    const version = await inClientReview();
    const request = await getActiveRequest(version._id);

    expect(await markClientResponded(request!._id, new Date())).toBe(true);
    expect(await markClientResponded(request!._id, new Date())).toBe(false);
  });

  it("refuses to auto-approve a request that is not yet due", async () => {
    const version = await inClientReview("standard");
    const request = await getActiveRequest(version._id);

    const outcome = await autoApproveExpiredRequest(request!._id, version._id, new Date());
    expect(outcome.approved).toBe(false);

    const final = await reloadVersion(version._id);
    expect(final.workflowStatus).toBe("pending_client_review");
  });

  /* --- Side effects ------------------------------------------------------ */

  it("writes activity and notifications for the hand-off to the client", async () => {
    const version = await inClientReview("urgent");

    const activity = await activityLogsCollection();
    const sent = await activity.findOne({ assetId: version._id, action: "review.sent_to_client" });
    expect(sent).not.toBeNull();
    expect(sent!.metadata.requestType).toBe("urgent");
    expect(sent!.metadata.timeoutHours).toBe(5);
    // The client is allowed to see this one.
    expect(sent!.clientVisible).toBe(true);

    const notifications = await notificationsCollection();
    const clientNotification = await notifications.findOne({
      recipientId: client.userId,
      type: "review.sent_to_client",
    });
    expect(clientNotification).not.toBeNull();
    expect(clientNotification!.title).toContain("Gấp");
  });

  it("does not notify the actor about their own action", async () => {
    const version = await submitted();
    const notifications = await notificationsCollection();

    const selfNotification = await notifications.findOne({
      recipientId: creator.userId,
      assetId: version._id,
      type: "version.submitted_internal",
    });
    expect(selfNotification).toBeNull();
  });

  it("keeps internal decision notes out of client-visible activity", async () => {
    const version = await submitted();
    await performTransition({
      video,
      version,
      action: "internal_request_changes",
      actor: actorOf(reviewer),
      note: "Colour grade is off in the middle third",
    });

    const activity = await activityLogsCollection();
    const entry = await activity.findOne({
      assetId: version._id,
      action: "review.internal_changes_requested",
    });

    expect(entry).not.toBeNull();
    expect(entry!.clientVisible).toBe(false);
    // The note lives on the decision record, not in the activity metadata.
    expect(JSON.stringify(entry!.metadata)).not.toContain("Colour grade");
  });

  it("requires a reason when an admin overrides", async () => {
    const version = await submitted();
    const admin = { userId: new ObjectId().toHexString(), roles: [], isProjectAdmin: true };

    await expect(
      performTransition({ video, version, action: "internal_approve", actor: admin }),
    ).rejects.toMatchObject({ status: 403 });

    const result = await performTransition({
      video,
      version,
      action: "internal_approve",
      actor: admin,
      overrideReason: "Reviewer unavailable and the client deadline is today",
    });

    expect(result.isOverride).toBe(true);

    const decisions = await reviewDecisionsCollection();
    const decision = await decisions.findOne({ assetId: version._id, stage: "internal" });
    expect(decision?.decision).toBe("admin_override");
  });
  /* --- Reviewer assignment ---------------------------------------------- */

  it("turns away an internal reviewer the video is not assigned to", async () => {
    const version = await submitted();
    const bystander = await addProjectMember(project, ["internal_reviewer"]);

    await expect(
      performTransition({
        video,
        version,
        action: "internal_approve",
        actor: actorOf(bystander),
      }),
    ).rejects.toMatchObject({ status: 403 });

    expect((await reloadVersion(version._id)).workflowStatus).toBe("pending_internal_review");
  });

  it("turns away a client reviewer the video is not assigned to", async () => {
    const version = await inClientReview();
    const bystander = await addProjectMember(project, ["client_reviewer"]);

    await expect(
      performTransition({
        video,
        version,
        action: "client_approve",
        actor: actorOf(bystander),
      }),
    ).rejects.toMatchObject({ status: 403 });

    expect((await reloadVersion(version._id)).workflowStatus).toBe("pending_client_review");
  });

  it("lets anyone with the role decide when the video names no reviewer", async () => {
    // The state of a project that has never set defaults: assignment narrows
    // the field, so an empty list must not lock the workflow.
    const unassigned = await makeVideo(project, { createdBy: creator.userId });
    const version = await makeVersion(project, unassigned, { uploadedBy: creator.userId });

    const draft = await performTransition({
      video: unassigned,
      version,
      action: "submit_internal",
      actor: actorOf(creator),
    });

    const result = await performTransition({
      video: unassigned,
      version: draft.version,
      action: "internal_approve",
      actor: actorOf(reviewer),
    });

    expect(result.version.workflowStatus).toBe("pending_client_review");
    expect(result.isOverride).toBe(false);
  });

  it("lets an admin decide for an assigned reviewer, with a reason", async () => {
    const version = await submitted();
    const admin = {
      userId: new ObjectId().toHexString(),
      roles: ["internal_reviewer"] as const,
      isProjectAdmin: true,
    };

    await expect(
      performTransition({
        video,
        version,
        action: "internal_approve",
        actor: { ...admin, roles: [...admin.roles] },
      }),
    ).rejects.toMatchObject({ status: 403 });

    const result = await performTransition({
      video,
      version,
      action: "internal_approve",
      actor: { ...admin, roles: [...admin.roles] },
      overrideReason: "Assigned reviewer is out and the client deadline is today",
    });

    expect(result.isOverride).toBe(true);
    expect(result.version.workflowStatus).toBe("pending_client_review");
  });
});
