import { expect, test } from "@playwright/test";
import {
  assignReviewers,
  createActor,
  createProject,
  currentVersionStatus,
  forceDeadlinePassed,
  grantRoles,
  runWorkerOnce,
  reviewUrl,
  uploadVideo,
  withDb,
  workspaceSlugOf,
} from "./phase2-helpers";
import { ObjectId } from "mongodb";

/**
 * Flow 5 from the spec: Standard/Urgent deadlines and automatic approval.
 *
 * The worker is invoked directly rather than waiting five hours; the deadline
 * is moved into the past, which is exactly the state the worker would find on
 * its own after the timeout elapsed.
 */

test.describe.configure({ mode: "serial" });

test("an unanswered client review is auto-approved exactly once", async ({ browser }) => {
  const admin = await createActor(browser, "aaadmin");
  const reviewer = await createActor(browser, "aareviewer");
  const client = await createActor(browser, "aaclient");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Auto Approval");

  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await assignReviewers(videoId, [reviewer.userId], [client.userId]);

  // Submit as Urgent, so the stored timeout is 5 hours.
  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await admin.page.getByRole("button", { name: "Submit for internal review" }).click();
  let dialog = admin.page.getByRole("dialog");
  await dialog.getByLabel("Client review deadline").click();
  await admin.page.getByRole("option", { name: /Urgent/ }).click();
  await dialog.getByRole("button", { name: "Submit" }).click();
  await expect(admin.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  await reviewer.page.goto(reviewUrl(slug, projectId, videoId));
  await reviewer.page.getByRole("button", { name: "Approve internal" }).click();
  dialog = reviewer.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Approve and send" }).click();
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_client_review",
    { timeout: 20_000 },
  );

  // The stored deadline is exactly five hours after the hand-off.
  const request = await withDb(async (db) =>
    db.collection("review_requests").findOne({ videoId: ObjectId.createFromHexString(videoId) }),
  );
  expect(request?.requestType).toBe("urgent");
  expect(request?.timeoutHours).toBe(5);
  expect(request!.dueAt.getTime() - request!.submittedAt.getTime()).toBe(5 * 60 * 60 * 1000);

  // The client is warned before it happens.
  await client.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(client.page.getByText("automatically approved")).toBeVisible({ timeout: 20_000 });

  // --- The deadline passes with no response -------------------------------
  await forceDeadlinePassed(videoId);

  const first = await runWorkerOnce();
  expect(first.autoApproved).toBe(1);

  // Running again changes nothing.
  const second = await runWorkerOnce();
  expect(second.autoApproved).toBe(0);

  expect(await currentVersionStatus(videoId)).toBe("approved");

  await withDb(async (db) => {
    const decisions = await db
      .collection("review_decisions")
      .find({ videoId: ObjectId.createFromHexString(videoId), decision: "auto_approved" })
      .toArray();

    expect(decisions).toHaveLength(1);
    expect(decisions[0].decisionSource).toBe("system");
    // Never attributed to a person who did not decide.
    expect(decisions[0].decidedBy).toBeNull();

    const events = await db.collection("activity_logs").countDocuments({
      videoId: ObjectId.createFromHexString(videoId),
      action: "review.auto_approved",
    });
    expect(events).toBe(1);

    const video = await db
      .collection("videos")
      .findOne({ _id: ObjectId.createFromHexString(videoId) });
    expect(video?.approvedAssetId).not.toBeNull();
  });

  // The UI labels it as automatic rather than pretending someone approved.
  await reviewer.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "auto_approved",
    { timeout: 20_000 },
  );

  await Promise.all([admin.close(), reviewer.close(), client.close()]);
});

test("a client comment before the deadline stops automatic approval", async ({ browser }) => {
  const admin = await createActor(browser, "cradmin");
  const reviewer = await createActor(browser, "crreviewer");
  const client = await createActor(browser, "crclient");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Client Responded");

  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await assignReviewers(videoId, [reviewer.userId], [client.userId]);

  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await admin.page.getByRole("button", { name: "Submit for internal review" }).click();
  let dialog = admin.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Submit" }).click();
  await expect(admin.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  await reviewer.page.goto(reviewUrl(slug, projectId, videoId));
  await reviewer.page.getByRole("button", { name: "Approve internal" }).click();
  dialog = reviewer.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Approve and send" }).click();
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_client_review",
    { timeout: 20_000 },
  );

  // --- The client comments, which stops the clock -------------------------
  await client.page.goto(reviewUrl(slug, projectId, videoId));
  const composer = client.page.getByLabel("Comment", { exact: true });
  await composer.click();
  await composer.fill("The colour looks warm to me");
  await client.page.getByRole("button", { name: "Send comment" }).click();
  await expect(client.page.getByText("The colour looks warm to me")).toBeVisible({
    timeout: 20_000,
  });

  await withDb(async (db) => {
    const request = await db
      .collection("review_requests")
      .findOne({ videoId: ObjectId.createFromHexString(videoId) });
    expect(request?.status).toBe("responded");
    expect(request?.firstClientResponseAt).not.toBeNull();
  });

  // Even past the deadline, the worker leaves it for the client to decide.
  await forceDeadlinePassed(videoId);
  const pass = await runWorkerOnce();
  expect(pass.autoApproved).toBe(0);

  expect(await currentVersionStatus(videoId)).toBe("pending_client_review");

  // The client can still decide manually.
  await client.page.reload();
  await client.page.getByRole("button", { name: "Approve version" }).first().click();
  dialog = client.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Approve version" }).click();
  await expect(client.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "approved",
    { timeout: 20_000 },
  );

  expect(await currentVersionStatus(videoId)).toBe("approved");

  await Promise.all([admin.close(), reviewer.close(), client.close()]);
});
