import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE_AUDIO,
  FIXTURE_IMAGE,
  reviewUrl,
  uploadMedia,
  waitForUploadsToSettle,
  workspaceSlugOf,
} from "./phase2-helpers";

/**
 * Reviewing something that is not a video.
 *
 * The app was built around one kind of file, so the risk in adding two more is
 * not that they fail loudly — it is that they half-work: an image with a
 * forty-millisecond timeline, a sound with a zoom control over nothing, a
 * drawing tool that opens a canvas on silence. What these check is that the
 * parts which do not apply are *absent*, not merely disabled.
 */

test.describe.configure({ mode: "serial" });

async function openGear(page: Page) {
  await expect(page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(0);
  await page.getByTestId("player-settings").click();
  await expect(page.locator('[data-slot="dropdown-menu-content"]').first()).toBeVisible();
}

test("an image is reviewed without a timeline", async ({ browser }) => {
  const admin = await createActor(browser, "kindimage");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Image Review");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_IMAGE);
  await waitForUploadsToSettle(admin.page);

  // The card names its size, because there is no length to name.
  await expect(admin.page.getByTestId("video-card").first()).toContainText("800 × 600");

  await admin.page.goto(reviewUrl(slug, projectId, videoId));

  // The picture is an img, not a video element pretending to hold a still.
  const picture = admin.page.getByTestId("review-image");
  await expect(picture).toBeVisible({ timeout: 30_000 });
  await expect(admin.page.getByTestId("review-video")).toHaveCount(0);

  // Nothing about moving through time: no scrubber, no play, no clock. The
  // name has to be exact — matching loosely also matches "Player settings",
  // which is a row that legitimately stays.
  await expect(admin.page.getByRole("slider", { name: "Seek" })).toHaveCount(0);
  await expect(admin.page.getByRole("button", { name: "Play", exact: true })).toHaveCount(0);
  await expect(admin.page.getByRole("button", { name: "Loop playback" })).toHaveCount(0);
  // And no place for a timestamp on a comment that can only be about one place.
  await expect(admin.page.getByLabel(/^Comment will be placed at/)).toHaveCount(0);

  // The gear keeps what applies to a picture and drops what does not.
  await openGear(admin.page);
  const rows = (await admin.page.getByRole("menuitem").allInnerTexts()).map(
    (row) => row.split("\n")[0],
  );
  expect(rows).toContain("Zoom");
  expect(rows).toContain("Guides");
  // Nothing to transcode and nothing to play faster.
  expect(rows).not.toContain("Quality");
  expect(rows).not.toContain("Speed");
  // And nothing that lifts one moment out of something that plays: a still is
  // already the frame, and the card menu hands over the original file.
  expect(rows).not.toContain("Download still");
  expect(rows).not.toContain("Set frame as thumbnail");
});

test("a drawing on an image is anchored where it was made", async ({ browser }) => {
  const admin = await createActor(browser, "kindimagedraw");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Image Draw");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_IMAGE);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(admin.page.getByTestId("review-image")).toBeVisible({ timeout: 30_000 });

  // The whole point of putting an image through this app: marking it up.
  await admin.page.getByLabel("Draw on this asset").click();
  await admin.page.getByLabel("Draw Rectangle").click();

  const stage = admin.page.getByTestId("video-stage");
  const box = (await stage.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await admin.page.mouse.move(cx - 50, cy - 40);
  await admin.page.mouse.down();
  await admin.page.mouse.move(cx + 50, cy + 40, { steps: 10 });
  await admin.page.mouse.up();

  await admin.page.getByLabel("Comment", { exact: true }).fill("Crop this tighter");
  await admin.page.getByRole("button", { name: "Send comment" }).click();
  await expect(admin.page.getByText("Crop this tighter")).toBeVisible({ timeout: 15_000 });

  // A still has no moment to jump to, so the comment carries no timecode chip.
  // Scoped by the comment's own article element — an ancestor selector that
  // matches nothing would make this pass without checking anything.
  const comment = admin.page.locator("article[data-comment-id]", {
    hasText: "Crop this tighter",
  });
  await expect(comment).toHaveCount(1);
  await expect(comment.getByRole("button", { name: /^Jump to/ })).toHaveCount(0);
});

test("audio keeps its timeline and loses everything about a picture", async ({ browser }) => {
  const admin = await createActor(browser, "kindaudio");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Audio Review");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_AUDIO);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(slug, projectId, videoId));

  const stage = admin.page.getByTestId("audio-stage");
  await expect(stage).toBeVisible({ timeout: 30_000 });

  // The waveform is what audio has instead of a picture; without it the stage
  // is a bar with a filename on it.
  await expect(admin.page.getByTestId("audio-waveform")).toBeVisible();

  // It still plays, so the scrubber stays.
  await expect(admin.page.getByRole("slider", { name: "Seek" })).toBeVisible();

  await openGear(admin.page);
  const rows = (await admin.page.getByRole("menuitem").allInnerTexts()).map(
    (row) => row.split("\n")[0],
  );
  expect(rows).toContain("Speed");
  // No picture: nothing to magnify, frame, or save as a still.
  expect(rows).not.toContain("Zoom");
  expect(rows).not.toContain("Guides");
  expect(rows).not.toContain("Download still");
  expect(rows).not.toContain("Set frame as thumbnail");
  await admin.page.keyboard.press("Escape");

  // And no drawing tool, because there is nothing to draw on.
  await expect(admin.page.getByLabel("Draw on this asset")).toHaveCount(0);

  // A comment on audio is still anchored to a moment.
  await admin.page.getByTestId("review-video").evaluate((element: HTMLVideoElement) => {
    element.pause();
    element.currentTime = 2;
  });
  await admin.page.getByLabel("Comment", { exact: true }).fill("Level drops here");
  await admin.page.getByRole("button", { name: "Send comment" }).click();
  await expect(admin.page.getByText("Level drops here")).toBeVisible({ timeout: 15_000 });

  const comment = admin.page.locator("article[data-comment-id]", {
    hasText: "Level drops here",
  });
  await expect(comment).toHaveCount(1);
  await expect(comment.getByRole("button", { name: /^Jump to/ })).toBeVisible();
});
