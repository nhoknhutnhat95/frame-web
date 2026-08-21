import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  grantRoles,
  reviewUrl,
  uploadVideo,
  waitForUploadsToSettle,
  workspaceSlugOf,
} from "./phase2-helpers";

/**
 * Who may delete a video.
 *
 * A content creator may remove their own work while it is still theirs to
 * change; anything with a reviewer on it, or anybody else's, is an admin's
 * call. The screen and the server read the same function, and both halves are
 * driven here — the menu is a courtesy, the request is the rule, and a test
 * that only checked the menu would miss a bypass entirely.
 */

test.describe.configure({ mode: "serial" });

/** Calls DELETE directly, the way anything not going through the menu would. */
async function deleteViaApi(page: Page, videoId: string) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/videos/${id}`, { method: "DELETE" });
    let message = "";
    try {
      message = ((await response.json()) as { error?: { message?: string } }).error?.message ?? "";
    } catch {
      // 204 has no body.
    }
    return { status: response.status, message };
  }, videoId);
}

function menuOf(page: Page) {
  return page.getByRole("menuitem").allInnerTexts();
}

test("a creator can delete their own draft", async ({ browser }) => {
  const admin = await createActor(browser, "deladmin");
  const creator = await createActor(browser, "delcreator");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Delete Own Draft");
  await grantRoles(projectId, creator.userId, ["content_creator"]);

  await creator.page.goto(`/w/${slug}/projects/${projectId}`);
  await uploadVideo(creator.page);
  await waitForUploadsToSettle(creator.page);
  await creator.page.reload();

  await creator.page.getByTestId("video-card").first().click({ button: "right" });
  const items = await menuOf(creator.page);
  expect(items).toContain("Delete");
  // Archiving is still an admin action; only the delete was loosened.
  expect(items).not.toContain("Archive");

  await creator.page.getByRole("menuitem", { name: "Delete" }).click();
  await creator.page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(creator.page.getByTestId("video-card")).toHaveCount(0, { timeout: 20_000 });
});

test("a creator cannot delete their own work once a reviewer has it", async ({ browser }) => {
  const admin = await createActor(browser, "delrevadmin");
  const creator = await createActor(browser, "delrevcreator");
  const reviewer = await createActor(browser, "delrevreviewer");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Delete In Review");
  await grantRoles(projectId, creator.userId, ["content_creator"]);
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await creator.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(creator.page);
  await waitForUploadsToSettle(creator.page);

  await creator.page.goto(reviewUrl(slug, projectId, videoId));
  await creator.page.getByRole("button", { name: "Submit for internal review" }).click();
  await creator.page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
  await expect(creator.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  // The menu stops offering it...
  await creator.page.goto(`/w/${slug}/projects/${projectId}`);
  await creator.page.getByTestId("video-card").first().click({ button: "right" });
  expect(await menuOf(creator.page)).not.toContain("Delete");
  await creator.page.keyboard.press("Escape");

  // ...and the request refuses it, with a reason that says what changed.
  const refused = await deleteViaApi(creator.page, videoId);
  expect(refused.status).toBe(403);
  expect(refused.message).toMatch(/reviewer/i);

  // An admin is still able to, which is the whole point of the exception.
  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  expect(await deleteViaApi(admin.page, videoId)).toMatchObject({ status: 204 });
});

test("a creator cannot delete somebody else's video", async ({ browser }) => {
  const admin = await createActor(browser, "delotheradmin");
  const creator = await createActor(browser, "delothercreator");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Delete Someone Else");
  await grantRoles(projectId, creator.userId, ["content_creator"]);

  // Uploaded by the admin, so it is not the creator's to remove.
  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await creator.page.goto(`/w/${slug}/projects/${projectId}`);
  await expect(creator.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  await creator.page.getByTestId("video-card").first().click({ button: "right" });
  expect(await menuOf(creator.page)).not.toContain("Delete");
  await creator.page.keyboard.press("Escape");

  const refused = await deleteViaApi(creator.page, videoId);
  expect(refused.status).toBe(403);
  expect(refused.message).toMatch(/somebody else/i);
});

test("a reviewer is never offered a delete, and is refused if they ask", async ({ browser }) => {
  const admin = await createActor(browser, "delrejadmin");
  const reviewer = await createActor(browser, "delrejreviewer");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Delete Reviewer");
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await reviewer.page.goto(`/w/${slug}/projects/${projectId}`);
  await expect(reviewer.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  await reviewer.page.getByTestId("video-card").first().click({ button: "right" });

  const items = await menuOf(reviewer.page);
  expect(items).not.toContain("Delete");
  expect(items).not.toContain("Archive");
  await reviewer.page.keyboard.press("Escape");

  expect(await deleteViaApi(reviewer.page, videoId)).toMatchObject({ status: 403 });
});
