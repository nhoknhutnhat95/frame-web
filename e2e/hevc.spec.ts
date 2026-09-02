import { ObjectId } from "mongodb";
import { expect, test } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE_HEVC,
  reviewUrl,
  runTranscodeOnce,
  uploadMedia,
  waitForUploadsToSettle,
  withDb,
} from "./phase2-helpers";

/**
 * An upload no browser plays, from the picker to the first frame.
 *
 * HEVC is what an iPhone records by default. It used to be refused at the
 * dialog — the button greyed out — and refused again on arrival for anyone who
 * got past that. Now it goes up, the card says a copy is being made, the worker
 * makes one at the clip's own height, and the review page plays that copy and
 * never offers the master.
 */

test.describe.configure({ mode: "serial" });

test("an HEVC clip is accepted, waits for its copy, and then plays it", async ({ browser }) => {
  const admin = await createActor(browser, "hevc");
  const projectId = await createProject(admin.page, "HEVC");

  await admin.page.goto(`/projects/${projectId}`);
  // Through the shared helper: the dialog no longer disables its button for
  // this file, which is the first half of the fix being exercised here.
  const videoId = await uploadMedia(admin.page, FIXTURE_HEVC);
  await waitForUploadsToSettle(admin.page);

  // Readied, not refused; and queued although it is below the whole ladder.
  const stored = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return db.collection("assets").findOne({ _id: video!.currentAssetId });
  });
  expect(stored?.status).toBe("ready");
  expect(stored?.videoCodec).toBe("hevc");
  expect(stored?.originalPlayable).toBe(false);
  expect(stored?.renditionStatus).toBe("pending");

  // The card is honest about the wait, and does not call it a failure.
  const card = admin.page.locator(`[data-testid="video-card"][data-video-id="${videoId}"]`);
  await expect(card).toHaveAttribute("data-playback", "preparing");
  await expect(card).toContainText("Đang dựng bản phát được");
  await expect(card).not.toContainText("Không phát được");

  // So is the review page: no video element to fail, a stage that says why.
  await admin.page.goto(reviewUrl(projectId, videoId));
  await expect(admin.page.getByTestId("copies-pending-stage")).toBeVisible({ timeout: 30_000 });
  await expect(admin.page.getByTestId("review-video")).toHaveCount(0);

  await runTranscodeOnce();

  // The open page notices on its own — no reload — and mounts the copy.
  const video = admin.page.getByTestId("review-video");
  await expect(video).toBeVisible({ timeout: 45_000 });
  await expect
    .poll(async () => video.evaluate((element: HTMLVideoElement) => element.videoHeight), {
      timeout: 30_000,
    })
    .toBe(360);

  // The master is never on the menu: there is no "Gốc" to fall back to.
  await admin.page.getByTestId("player-settings").click();
  await admin.page.getByRole("menuitem", { name: /^Chất lượng/ }).hover();
  await admin.page.keyboard.press("ArrowRight");
  await expect(admin.page.getByRole("menuitem", { name: /^360p/ })).toBeVisible({
    timeout: 15_000,
  });
  await expect(admin.page.getByRole("menuitem", { name: /^Gốc/ })).toHaveCount(0);
  await admin.page.keyboard.press("Escape");

  // And the board agrees, without anyone reloading it.
  await admin.page.goto(`/projects/${projectId}`);
  await expect(card).toHaveAttribute("data-playback", "ready", { timeout: 30_000 });
});
