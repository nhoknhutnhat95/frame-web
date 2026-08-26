import { expect, test } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE,
  grantRoles,
  reviewUrl,
  uploadVideo,
  waitForUploadsToSettle,
  waitForVersionCount,
} from "./phase2-helpers";

/**
 * Uploading a new version from the card.
 *
 * The card already knows which video it is, so the dialog it opens should not
 * ask. The other half is that the menu offers the action exactly when the
 * server would accept it — a row that is enabled over an approved version
 * leads somewhere that refuses, which reads as a broken app rather than a rule.
 */

test.describe.configure({ mode: "serial" });

test("the card's menu uploads a version without asking which video", async ({ browser }) => {
  const admin = await createActor(browser, "uvadmin");
  const projectId = await createProject(admin.page, "Upload Version");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.reload();

  await admin.page.getByTestId("video-card").first().click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Upload a new version" }).click();

  const dialog = admin.page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toHaveText("Upload a new version");
  // It names the target instead of asking for it.
  await expect(dialog).toContainText("Adding to");
  await expect(dialog.getByLabel("This script is")).toBeHidden();
  await expect(dialog.getByLabel("Made from the script")).toBeHidden();

  // What changed is still required: a version with no note is a version nobody
  // can review against the last one.
  await dialog.getByLabel("File", { exact: true }).setInputFiles(FIXTURE);

  // Only now can it say which version this is: the number belongs to the line
  // the file joins, and the card holds a script as well as a cut.
  await expect(dialog).toContainText("This becomes video v2 of");
  await dialog.getByRole("button", { name: "Upload" }).click();
  await expect(dialog).toContainText(/describe what changed/i);

  await dialog.getByRole("textbox", { name: /What changed|Notes/ }).fill("Regraded the opening");
  await dialog.getByRole("button", { name: "Upload" }).click();

  await waitForUploadsToSettle(admin.page);
  await waitForVersionCount(videoId, 3);

  await admin.page.goto(reviewUrl(projectId, videoId));
  // v2 of the cut, on a card that also holds a script at v1. The numbers run
  // per kind, so three versions on the card is not a v3 on any of its lines.
  await expect(admin.page.getByText("Video v2").first()).toBeVisible({ timeout: 120_000 });
});

test("the row is offered exactly when a version would be accepted", async ({ browser }) => {
  const admin = await createActor(browser, "uvstate");
  const creator = await createActor(browser, "uvcreator");
  const reviewer = await createActor(browser, "uvreviewer");
  const projectId = await createProject(admin.page, "Upload Version States");
  await grantRoles(projectId, creator.userId, ["content_creator"]);
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await creator.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(creator.page);
  await waitForUploadsToSettle(creator.page);

  const row = () => creator.page.getByRole("menuitem").filter({ hasText: /^(Upload a new version|Add )/ });
  async function openMenu() {
    await creator.page.reload();
    await creator.page.getByTestId("video-card").first().click({ button: "right" });
  }

  // Draft: the work is the creator's, so it takes a new version.
  await openMenu();
  await expect(row()).toBeEnabled();
  await creator.page.keyboard.press("Escape");

  // In review: uploading here would move the video on under the reviewer.
  await creator.page.goto(reviewUrl(projectId, videoId));
  await creator.page.getByRole("button", { name: "Submit for internal review" }).click();
  await creator.page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
  await expect(creator.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  await creator.page.goto(`/projects/${projectId}`);
  await openMenu();
  // The cut's line is shut, and the row says so by naming what is left rather
  // than offering "a new version" of the one thing that cannot take one. Sound
  // and stills are their own lines and were never in this reviewer's queue.
  await expect(row()).toContainText("Add audio, image");
  await expect(row()).not.toContainText("video");
  await creator.page.keyboard.press("Escape");

  // Changes requested: the ball is back with the creator.
  await reviewer.page.goto(reviewUrl(projectId, videoId));
  await reviewer.page.getByRole("button", { name: "Request changes" }).click();
  const note = reviewer.page.getByRole("dialog");
  await note.getByRole("textbox").fill("Trim the opening");
  await note.getByRole("button", { name: /Request changes|Submit|Send/ }).click();
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "internal_changes_requested",
    { timeout: 20_000 },
  );

  await creator.page.goto(`/projects/${projectId}`);
  await openMenu();
  await expect(row()).toBeEnabled();
});

test("a reviewer is never offered it", async ({ browser }) => {
  const admin = await createActor(browser, "uvnoadmin");
  const reviewer = await createActor(browser, "uvnoreviewer");
  const projectId = await createProject(admin.page, "Upload Version Rights");
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await admin.page.goto(`/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await reviewer.page.goto(`/projects/${projectId}`);
  await expect(reviewer.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  await reviewer.page.getByTestId("video-card").first().click({ button: "right" });

  // Not disabled — absent. A reviewer does not upload at all.
  await expect(
    reviewer.page.getByRole("menuitem").filter({ hasText: /^(Upload a new version|Add )/ }),
  ).toHaveCount(0);
});
