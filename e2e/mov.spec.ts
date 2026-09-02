import { ObjectId } from "mongodb";
import { expect, test } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE_MOV,
  reviewUrl,
  runTranscodeOnce,
  uploadMedia,
  waitForUploadsToSettle,
  withDb,
} from "./phase2-helpers";

/**
 * A QuickTime upload, from the picker to the first frame.
 *
 * The file holds H.264 — the one codec every browser plays — and is still
 * transcoded, because the container is what browsers disagree about. So this
 * is the container rule end to end: the picker accepts the file, the dialog
 * lets it through, the card waits, the worker makes an MP4, and the review
 * page plays that and never offers the master.
 */

test.describe.configure({ mode: "serial" });

test("a .mov is accepted, waits for its MP4, and then plays it", async ({ browser }) => {
  const admin = await createActor(browser, "quicktime");
  const projectId = await createProject(admin.page, "QuickTime");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_MOV);
  await waitForUploadsToSettle(admin.page);

  // The container rule, not the codec verdict: H.264, and still not playable
  // from its original.
  const stored = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return db.collection("assets").findOne({ _id: video!.currentAssetId });
  });
  expect(stored?.safeExtension).toBe("mov");
  expect(stored?.videoCodec).toBe("h264");
  expect(stored?.originalPlayable).toBe(false);
  expect(stored?.renditionStatus).toBe("pending");

  const card = admin.page.locator(`[data-testid="video-card"][data-video-id="${videoId}"]`);
  await expect(card).toHaveAttribute("data-playback", "preparing");
  await expect(card).toContainText("Đang dựng bản phát được");

  await runTranscodeOnce();

  await admin.page.goto(reviewUrl(projectId, videoId));
  const video = admin.page.getByTestId("review-video");
  await expect(video).toBeVisible({ timeout: 45_000 });
  await expect
    .poll(async () => video.evaluate((element: HTMLVideoElement) => element.videoHeight), {
      timeout: 30_000,
    })
    .toBe(360);

  await admin.page.getByTestId("player-settings").click();
  await admin.page.getByRole("menuitem", { name: /^Chất lượng/ }).hover();
  await admin.page.keyboard.press("ArrowRight");
  await expect(admin.page.getByRole("menuitem", { name: /^360p/ })).toBeVisible({
    timeout: 15_000,
  });
  await expect(admin.page.getByRole("menuitem", { name: /^Gốc/ })).toHaveCount(0);
});
