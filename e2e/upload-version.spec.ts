import { expect, test } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE,
  grantRoles,
  reviewUrl,
  uploadVideo,
  waitForUploadsToSettle,
  cardOfKind,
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
  await admin.page.getByRole("menuitem", { name: "Tải lên bản mới" }).click();

  const dialog = admin.page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toHaveText("Tải lên bản mới");
  // It names the target instead of asking for it.
  // It names the version and the card, and asks nothing else: a version of
  // this asset can only be this kind, on this card.
  await expect(dialog).toContainText("Đây sẽ là v2 của");
  await expect(dialog.getByLabel("Làm ra từ kịch bản")).toBeHidden();
  await expect(dialog.getByLabel("Tiêu đề")).toBeHidden();

  // What changed is still required: a version with no note is a version nobody
  // can review against the last one.
  await dialog.getByLabel("Tệp", { exact: true }).setInputFiles(FIXTURE);

  await dialog.getByRole("button", { name: "Tải lên" }).click();
  await expect(dialog).toContainText(/Mô tả bản này thay đổi những gì/i);

  await dialog
    .getByRole("textbox", { name: /Đã thay đổi gì|Ghi chú/ })
    .fill("Regraded the opening");
  await dialog.getByRole("button", { name: "Tải lên" }).click();

  await waitForUploadsToSettle(admin.page);
  await waitForVersionCount(videoId, 2);

  await admin.page.goto(reviewUrl(projectId, videoId));
  // v2 of the cut. The script is a card of its own and its versions are not
  // counted here.
  await expect(admin.page.getByText("v2").first()).toBeVisible({ timeout: 120_000 });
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

  const row = () =>
    creator.page
      .getByRole("menuitem")
      .filter({ hasText: /^(Tải lên bản mới|Tạo nội dung từ cái này)/ });
  async function openMenu() {
    await creator.page.reload();
    // The cut, not the script it was made from: the board groups by script, so
    // the first card is the words.
    await cardOfKind(creator.page, "video").click({ button: "right" });
  }

  // Draft: the work is the creator's, so it takes a new version.
  await openMenu();
  await expect(row()).toBeEnabled();
  await creator.page.keyboard.press("Escape");

  // In review: uploading here would move the video on under the reviewer.
  await creator.page.goto(reviewUrl(projectId, videoId));
  await creator.page.getByRole("button", { name: "Gửi duyệt nội bộ" }).click();
  await creator.page.getByRole("dialog").getByRole("button", { name: "Gửi" }).click();
  await expect(creator.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  await creator.page.goto(`/projects/${projectId}`);
  await openMenu();
  // This card is shut while it waits, and says why.
  await expect(row()).toBeDisabled();
  await expect(row()).toContainText("Đang duyệt");
  await creator.page.keyboard.press("Escape");

  // The script is a card of its own and was never in this reviewer's queue, so
  // sound and stills can still be started from it while the cut waits.
  await cardOfKind(creator.page, "script").click({ button: "right" });
  await expect(
    creator.page.getByRole("menuitem", { name: "Tạo nội dung từ cái này" }),
  ).toBeVisible();
  await creator.page.keyboard.press("Escape");

  // Changes requested: the ball is back with the creator.
  await reviewer.page.goto(reviewUrl(projectId, videoId));
  await reviewer.page.getByRole("button", { name: "Yêu cầu sửa" }).click();
  const note = reviewer.page.getByRole("dialog");
  await note.getByRole("textbox").fill("Trim the opening");
  await note.getByRole("button", { name: /Yêu cầu sửa|Gửi/ }).click();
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
  // The script and the cut made from it, each a card of its own.
  await expect(reviewer.page.getByTestId("video-card")).toHaveCount(2, { timeout: 20_000 });

  // Not disabled — absent, on both. A reviewer does not upload at all, and the
  // approved script would otherwise offer to start something from it.
  for (const kind of ["script", "video"]) {
    await cardOfKind(reviewer.page, kind).click({ button: "right" });
    await expect(
      reviewer.page
        .getByRole("menuitem")
        .filter({ hasText: /^(Tải lên bản mới|Tạo nội dung từ cái này)/ }),
    ).toHaveCount(0);
    await reviewer.page.keyboard.press("Escape");
  }
});
