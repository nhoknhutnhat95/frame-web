import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  grantRoles,
  reviewUrl,
  uploadVideo,
  uploadNextVersion,
  waitForUploadsToSettle,
  cardOfKind,
  FIXTURE,
} from "./phase2-helpers";

/**
 * Who may delete a video.
 *
 * A content creator may remove their own work until a reviewer has decided
 * something about it; after that, or for anybody else's, it is an admin's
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
    let removed = "";
    try {
      // The reply says which of the two things it did, because the same call
      // means "take this version off" on a card that has an earlier one.
      const body = (await response.json()) as {
        error?: { message?: string };
        removed?: string;
      };
      message = body.error?.message ?? "";
      removed = body.removed ?? "";
    } catch {
      // A refusal without a body.
    }
    return { status: response.status, message, removed };
  }, videoId);
}

function menuOf(page: Page) {
  return page.getByRole("menuitem").allInnerTexts();
}

test("a creator can take back their own upload before anyone decides on it", async ({
  browser,
}) => {
  const admin = await createActor(browser, "deladmin");
  const creator = await createActor(browser, "delcreator");
  const projectId = await createProject(admin.page, "Delete Own Draft");
  await grantRoles(projectId, creator.userId, ["content_creator"]);

  await creator.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(creator.page);
  await waitForUploadsToSettle(creator.page);
  await creator.page.reload();

  // Uploading sent it to internal review (D143). Nobody has decided anything
  // yet, so a wrong file is still the creator's to take back.
  await creator.page.goto(reviewUrl(projectId, videoId));
  await expect(creator.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );
  await creator.page.goto(`/projects/${projectId}`);

  // The cut, not the script above it: the script is approved, and an approved
  // asset is nobody's to delete.
  await cardOfKind(creator.page, "video").click({ button: "right" });
  const items = await menuOf(creator.page);
  expect(items).toContain("Xoá");
  // Archiving is still an admin action; only the delete was loosened.
  expect(items).not.toContain("Lưu trữ");

  await creator.page.getByRole("menuitem", { name: "Xoá" }).click();
  await creator.page.getByRole("button", { name: "Xoá", exact: true }).click();
  // The script it was made from is a card of its own and stays where it is.
  await expect(creator.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
});

test("a creator cannot delete their own work once a reviewer has passed it", async ({
  browser,
}) => {
  const admin = await createActor(browser, "delrevadmin");
  const creator = await createActor(browser, "delrevcreator");
  const reviewer = await createActor(browser, "delrevreviewer");
  const projectId = await createProject(admin.page, "Delete In Review");
  await grantRoles(projectId, creator.userId, ["content_creator"]);
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await creator.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(creator.page);
  await waitForUploadsToSettle(creator.page);

  // Passed on to the client: a reviewer has now decided something about it.
  await reviewer.page.goto(reviewUrl(projectId, videoId));
  await reviewer.page.getByRole("button", { name: "Duyệt nội bộ" }).click();
  await reviewer.page.getByRole("dialog").getByRole("button", { name: "Duyệt và gửi" }).click();
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_client_review",
    { timeout: 20_000 },
  );

  // The menu stops offering it — on the cut, which is the card in question;
  // the script above it is approved and never offered it at all...
  await creator.page.goto(`/projects/${projectId}`);
  await cardOfKind(creator.page, "video").click({ button: "right" });
  expect(await menuOf(creator.page)).not.toContain("Xoá");
  await creator.page.keyboard.press("Escape");

  // ...and the request refuses it, with a reason that says what changed.
  const refused = await deleteViaApi(creator.page, videoId);
  expect(refused.status).toBe(403);
  expect(refused.message).toMatch(/người duyệt/i);

  // An admin is still able to, which is the whole point of the exception.
  await admin.page.goto(`/projects/${projectId}`);
  // One version on this card, so there is nothing to fall back to and the card
  // itself goes — which the reply says rather than leaving the caller to guess.
  expect(await deleteViaApi(admin.page, videoId)).toMatchObject({
    status: 200,
    removed: "asset",
  });
});

test("a creator cannot delete somebody else's video", async ({ browser }) => {
  const admin = await createActor(browser, "delotheradmin");
  const creator = await createActor(browser, "delothercreator");
  const projectId = await createProject(admin.page, "Delete Someone Else");
  await grantRoles(projectId, creator.userId, ["content_creator"]);

  // Uploaded by the admin, so it is not the creator's to remove.
  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await creator.page.goto(`/projects/${projectId}`);
  // Two cards: the script and the cut. The cut is the one that is not theirs.
  await expect(creator.page.getByTestId("video-card")).toHaveCount(2, { timeout: 20_000 });
  await cardOfKind(creator.page, "video").click({ button: "right" });
  expect(await menuOf(creator.page)).not.toContain("Xoá");
  await creator.page.keyboard.press("Escape");

  const refused = await deleteViaApi(creator.page, videoId);
  expect(refused.status).toBe(403);
  expect(refused.message).toMatch(/người khác/i);
});

test("a reviewer is never offered a delete, and is refused if they ask", async ({ browser }) => {
  const admin = await createActor(browser, "delrejadmin");
  const reviewer = await createActor(browser, "delrejreviewer");
  const projectId = await createProject(admin.page, "Delete Reviewer");
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await reviewer.page.goto(`/projects/${projectId}`);
  await expect(reviewer.page.getByTestId("video-card")).toHaveCount(2, { timeout: 20_000 });
  await cardOfKind(reviewer.page, "video").click({ button: "right" });

  const items = await menuOf(reviewer.page);
  expect(items).not.toContain("Xoá");
  expect(items).not.toContain("Lưu trữ");
  await reviewer.page.keyboard.press("Escape");

  expect(await deleteViaApi(reviewer.page, videoId)).toMatchObject({ status: 403 });
});

test("deleting a later version keeps the card and everything said about the first", async ({
  browser,
}) => {
  const admin = await createActor(browser, "delv2");
  const projectId = await createProject(admin.page, "Delete One Version");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  // A note on v1 — the thing that used to disappear.
  await admin.page.goto(reviewUrl(projectId, videoId));
  await admin.page.getByLabel("Bình luận", { exact: true }).fill("The second half drags");
  await admin.page.getByRole("button", { name: "Gửi bình luận" }).click();
  await expect(admin.page.getByText("The second half drags")).toBeVisible({ timeout: 20_000 });

  await admin.page.goto(`/projects/${projectId}`);
  await uploadNextVersion(admin.page, "video", FIXTURE, "Tightened the middle");
  await admin.page.reload();

  // The menu says which version is going, so the dialog is not the first place
  // anybody learns what "delete" means here.
  await cardOfKind(admin.page, "video").click({ button: "right" });
  const items = await menuOf(admin.page);
  expect(items).toContain("Xoá v2");
  expect(items).not.toContain("Xoá");

  await admin.page.getByRole("menuitem", { name: "Xoá v2" }).click();
  await admin.page.getByRole("button", { name: "Xoá", exact: true }).click();

  // The card is still there, standing on v1 again.
  const card = cardOfKind(admin.page, "video");
  await expect(card).toHaveCount(1, { timeout: 20_000 });
  await expect(card.getByText("v1", { exact: true })).toBeVisible({ timeout: 20_000 });

  // And so is what was written about it, which is the whole reason this is not
  // an asset delete.
  await admin.page.goto(reviewUrl(projectId, videoId));
  await expect(admin.page.getByText("The second half drags")).toBeVisible({ timeout: 20_000 });
  // v2 had taken v1's place in internal review; with v2 gone, v1 is back in
  // it rather than left a draft that nothing would ever send on (D143).
  await expect(admin.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  // One version left, so the next delete is the card's — said in those words.
  await admin.page.goto(`/projects/${projectId}`);
  await cardOfKind(admin.page, "video").click({ button: "right" });
  expect(await menuOf(admin.page)).toContain("Xoá");
});
