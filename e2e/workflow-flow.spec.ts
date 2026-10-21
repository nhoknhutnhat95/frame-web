import { expect, test } from "@playwright/test";
import {
  assignReviewers,
  createActor,
  createProject,
  grantRoles,
  reviewUrl,
  uploadVideo,
  waitForUploadsToSettle,
  cardOfKind,
  waitForVersionCount,
} from "./phase2-helpers";

/**
 * Flows 1 and 2 from the spec: internal review, then client review and
 * versioning.
 */

test.describe.configure({ mode: "serial" });

test("internal review, client review and version history", async ({ browser }) => {
  const admin = await createActor(browser, "wfadmin");
  const creator = await createActor(browser, "wfcreator");
  const reviewer = await createActor(browser, "wfreviewer");
  const client = await createActor(browser, "wfclient");
  const projectId = await createProject(admin.page, "Workflow Flow");

  await grantRoles(projectId, creator.userId, ["content_creator"]);
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  // --- Creator uploads v1, which is what sends it -------------------------
  await creator.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(creator.page);
  await assignReviewers(videoId, [reviewer.userId], [client.userId]);

  // No draft, and nothing to send: finishing the upload put it in front of the
  // internal reviewers (D143).
  await creator.page.goto(reviewUrl(projectId, videoId));
  await expect(creator.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );
  await expect(creator.page.getByRole("button", { name: "Gửi duyệt nội bộ" })).toHaveCount(0);

  // Waiting on somebody, so the row carries a countdown. Internal review has a
  // deadline of its own; what it does not have is an automatic consequence.
  await expect(creator.page.getByText(/^còn /)).toBeVisible({ timeout: 20_000 });

  // A creator holds no reviewing role, so there is nothing to press. That
  // it is their own upload has stopped coming into it: see the test at the
  // foot of this file, where one person holds both roles.
  await expect(creator.page.getByRole("button", { name: "Duyệt nội bộ" })).toHaveCount(0);

  // --- Client must not see it yet -----------------------------------------
  await client.page.goto(`/projects/${projectId}`);
  await expect(client.page.getByText("sample-5s")).toHaveCount(0);

  // The internally reviewed version is not reachable by URL either.
  await client.page.goto(reviewUrl(projectId, videoId));
  await expect(client.page.getByRole("button", { name: "Duyệt bản này" })).toHaveCount(0);

  // --- Internal reviewer requests changes ---------------------------------
  await reviewer.page.goto(reviewUrl(projectId, videoId));
  await reviewer.page.getByRole("button", { name: "Yêu cầu sửa" }).click();
  let dialog = reviewer.page.getByRole("dialog");
  await dialog.getByLabel("Cần sửa gì").fill("Trim the opening two seconds");
  await dialog.getByRole("button", { name: "Yêu cầu sửa" }).click();
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "internal_changes_requested",
    { timeout: 20_000 },
  );

  // --- Creator sees it on the dashboard and uploads v2 ---------------------
  await creator.page.goto(`/dashboard`);
  // The dashboard card, by its heading. A bare text match now finds the status
  // badges as well: in English "Changes requested" and "Internal changes" were
  // different strings, and in Vietnamese one contains the other.
  await expect(creator.page.getByRole("heading", { name: "Đang bị yêu cầu sửa" })).toBeVisible({
    timeout: 20_000,
  });

  // Another version of the cut, through that card's own menu. The New Asset
  // dialog makes a *new* asset from a script, which is a different act.
  await creator.page.goto(`/projects/${projectId}`);
  await cardOfKind(creator.page, "video").click({ button: "right" });
  await creator.page.getByRole("menuitem", { name: "Tải lên bản mới" }).click();

  const uploadDialog = creator.page.getByRole("dialog");
  await uploadDialog
    .getByLabel("Tệp", { exact: true })
    .setInputFiles("src/test/fixtures/sample-5s.mp4");
  await uploadDialog
    .getByRole("textbox", { name: /Đã thay đổi gì|Ghi chú/ })
    .fill("Trimmed the opening as requested");
  // Said, not asked: every review has the same three days, and uploading is
  // what starts the first of them.
  await expect(uploadDialog.getByTestId("review-window-note")).toContainText("3 ngày");
  await expect(uploadDialog.getByTestId("review-window-note")).toContainText(
    "tới tay người duyệt nội bộ",
  );
  await expect(uploadDialog.getByLabel("Hạn duyệt")).toHaveCount(0);
  await uploadDialog.getByRole("button", { name: "Tải lên" }).click();

  await waitForUploadsToSettle(creator.page);
  await waitForVersionCount(videoId, 2);

  await creator.page.goto(reviewUrl(projectId, videoId));
  await expect(creator.page.getByText("v2").first()).toBeVisible({ timeout: 120_000 });

  // Back with the internal reviewer as soon as it finished uploading.
  await expect(creator.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  // --- Internal approve sends it to the client ----------------------------
  await reviewer.page.goto(reviewUrl(projectId, videoId));
  await reviewer.page.getByRole("button", { name: "Duyệt nội bộ" }).click();
  dialog = reviewer.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Duyệt và gửi" }).click();
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_client_review",
    { timeout: 20_000 },
  );

  // And now it counts down, because this one has a deadline and passing it
  // approves the version.
  await expect(reviewer.page.getByText(/^còn /)).toBeVisible({ timeout: 20_000 });

  // --- Client approves v2 --------------------------------------------------
  await client.page.goto(reviewUrl(projectId, videoId));
  await expect(client.page.getByText("tự động được duyệt")).toBeVisible({ timeout: 20_000 });

  await client.page.getByRole("button", { name: "Duyệt bản này" }).first().click();
  dialog = client.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Duyệt bản này" }).click();
  await expect(client.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "approved",
    { timeout: 20_000 },
  );

  // --- History shows this asset's versions, and only its own ---------------
  // Two: the first cut and the revision just approved. The script is a card of
  // its own and its history is not mixed into this one.
  await reviewer.page.goto(reviewUrl(projectId, videoId));
  await reviewer.page.getByRole("button", { name: /v2/ }).first().click();
  for (const label of [/v1/, /v2/]) {
    await expect(reviewer.page.getByRole("menuitem", { name: label })).toBeVisible();
  }

  await Promise.all([admin.close(), creator.close(), reviewer.close(), client.close()]);
});

test("an unassigned video can still be reviewed by anyone holding the role", async ({
  browser,
}) => {
  // Every video starts with no reviewers named, and most stay that way. The
  // other flows all assign somebody, which is why three separate copies of the
  // assignment rule could disagree about this case without anything failing:
  // the screen hid the buttons, and the route guard refused the decision the
  // policy behind it would have allowed.
  const creator = await createActor(browser, "unassignedcreator");
  const reviewer = await createActor(browser, "unassignedreviewer");
  const projectId = await createProject(creator.page, "Unassigned Flow");
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await creator.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(creator.page);
  // Deliberately no assignReviewers call.

  await creator.page.goto(reviewUrl(projectId, videoId));
  await expect(creator.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  // The screen offers the decision...
  await reviewer.page.goto(reviewUrl(projectId, videoId));
  await reviewer.page.getByRole("button", { name: "Yêu cầu sửa" }).click();

  const dialog = reviewer.page.getByRole("dialog");
  await dialog.getByLabel("Cần sửa gì").fill("Trim the opening two seconds");
  await dialog.getByRole("button", { name: "Yêu cầu sửa" }).click();

  // ...and the server honours it.
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "internal_changes_requested",
    { timeout: 20_000 },
  );

  await Promise.all([creator.close(), reviewer.close()]);
});

test("the project's admin approves in the client's place from the review screen", async ({
  browser,
}) => {
  // D144. A client who says yes on the phone needs somebody to write it down,
  // and the client's own buttons are on the admin's screen for it — whoever
  // the stage names, with no reason asked.
  const admin = await createActor(browser, "forclientadmin");
  const client = await createActor(browser, "forclientclient");
  const projectId = await createProject(admin.page, "For The Client");
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await assignReviewers(videoId, [], [client.userId]);

  await admin.page.goto(reviewUrl(projectId, videoId));
  await admin.page.getByRole("button", { name: "Duyệt nội bộ" }).click();
  await admin.page.getByRole("dialog").getByRole("button", { name: "Duyệt và gửi" }).click();
  await expect(admin.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_client_review",
    { timeout: 20_000 },
  );

  await admin.page.getByRole("button", { name: "Duyệt bản này" }).first().click();
  const dialog = admin.page.getByRole("dialog");
  await expect(dialog.getByLabel("Lý do")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Duyệt bản này" }).click();
  await expect(admin.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "approved",
    { timeout: 20_000 },
  );

  // The log says who, in words, rather than that the client approved.
  await admin.page.goto(`/projects/${projectId}?tab=activity`);
  await expect(admin.page.getByText(/Quản trị viên duyệt thay khách/).first()).toBeVisible({
    timeout: 20_000,
  });

  await Promise.all([admin.close(), client.close()]);
});

test("one person who uploads and reviews decides on their own version", async ({ browser }) => {
  // The small-team case. A two-person rule used to stand here: whoever
  // uploaded a version could not decide on it, whatever roles they held, and
  // the screen said as much. On a team where the editor is also the reviewer
  // that left the work waiting for somebody who does not exist.
  const admin = await createActor(browser, "bothhatsadmin");
  const solo = await createActor(browser, "bothhatssolo");
  const projectId = await createProject(admin.page, "Both Hats");
  await grantRoles(projectId, solo.userId, ["content_creator", "internal_reviewer"]);

  await solo.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(solo.page);
  await waitForUploadsToSettle(solo.page);
  await solo.page.goto(reviewUrl(projectId, videoId));

  await expect(solo.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  // The sentence that used to sit here instead of the buttons.
  await expect(solo.page.getByText("Bạn tải bản này lên")).toHaveCount(0);

  await solo.page.getByRole("button", { name: "Duyệt nội bộ" }).click();
  const dialog = solo.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Duyệt và gửi" }).click();
  await expect(solo.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_client_review",
    { timeout: 20_000 },
  );
});
