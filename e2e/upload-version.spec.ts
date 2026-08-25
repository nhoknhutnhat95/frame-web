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
  workspaceSlugOf,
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
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Upload Version");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.reload();

  await admin.page.getByTestId("video-card").first().click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Upload v3" }).click();

  const dialog = admin.page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toHaveText("Upload a new version");
  // It names the target instead of asking for it.
  await expect(dialog).toContainText("This becomes v3 of");
  await expect(dialog.getByLabel("This upload is")).toBeHidden();
  await expect(dialog.getByLabel("Asset", { exact: true })).toBeHidden();

  // What changed is still required: a version with no note is a version nobody
  // can review against the last one.
  await dialog.getByLabel("File", { exact: true }).setInputFiles(FIXTURE);
  await dialog.getByRole("button", { name: "Upload" }).click();
  await expect(dialog).toContainText(/describe what changed/i);

  await dialog.getByLabel("What changed").fill("Regraded the opening");
  await dialog.getByRole("button", { name: "Upload" }).click();

  await waitForUploadsToSettle(admin.page);
  await waitForVersionCount(videoId, 2);

  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  // v3: the card began with its script at v1 and the first cut is v2.
  await expect(admin.page.getByText("v3").first()).toBeVisible({ timeout: 120_000 });
});

test("the row is offered exactly when a version would be accepted", async ({ browser }) => {
  const admin = await createActor(browser, "uvstate");
  const creator = await createActor(browser, "uvcreator");
  const reviewer = await createActor(browser, "uvreviewer");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Upload Version States");
  await grantRoles(projectId, creator.userId, ["content_creator"]);
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await creator.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(creator.page);
  await waitForUploadsToSettle(creator.page);

  const row = () => creator.page.getByRole("menuitem").filter({ hasText: /^Upload v/ });
  async function openMenu() {
    await creator.page.reload();
    await creator.page.getByTestId("video-card").first().click({ button: "right" });
  }

  // Draft: the work is the creator's, so it takes a new version.
  await openMenu();
  await expect(row()).toBeEnabled();
  await creator.page.keyboard.press("Escape");

  // In review: uploading here would move the video on under the reviewer.
  await creator.page.goto(reviewUrl(slug, projectId, videoId));
  await creator.page.getByRole("button", { name: "Submit for internal review" }).click();
  await creator.page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
  await expect(creator.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  await creator.page.goto(`/w/${slug}/projects/${projectId}`);
  await openMenu();
  await expect(row()).toBeDisabled();
  await expect(row()).toContainText("In review");
  await creator.page.keyboard.press("Escape");

  // Changes requested: the ball is back with the creator.
  await reviewer.page.goto(reviewUrl(slug, projectId, videoId));
  await reviewer.page.getByRole("button", { name: "Request changes" }).click();
  const note = reviewer.page.getByRole("dialog");
  await note.getByRole("textbox").fill("Trim the opening");
  await note.getByRole("button", { name: /Request changes|Submit|Send/ }).click();
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "internal_changes_requested",
    { timeout: 20_000 },
  );

  await creator.page.goto(`/w/${slug}/projects/${projectId}`);
  await openMenu();
  await expect(row()).toBeEnabled();
});

test("a reviewer is never offered it", async ({ browser }) => {
  const admin = await createActor(browser, "uvnoadmin");
  const reviewer = await createActor(browser, "uvnoreviewer");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Upload Version Rights");
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await reviewer.page.goto(`/w/${slug}/projects/${projectId}`);
  await expect(reviewer.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  await reviewer.page.getByTestId("video-card").first().click({ button: "right" });

  // Not disabled — absent. A reviewer does not upload at all.
  await expect(
    reviewer.page.getByRole("menuitem").filter({ hasText: /^Upload v/ }),
  ).toHaveCount(0);
});
