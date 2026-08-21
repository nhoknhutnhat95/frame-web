import { ObjectId } from "mongodb";
import { expect, test } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE_720P,
  reviewUrl,
  runTranscodeOnce,
  waitForUploadsToSettle,
  withDb,
  workspaceSlugOf,
} from "./phase2-helpers";

/**
 * Playing a smaller copy of a video.
 *
 * The encode happens in a worker, so a version is playable before its
 * alternatives exist and the picker has to say so rather than showing nothing.
 * What matters most here is that switching does not throw the viewer back to
 * the start: a reviewer at 3:20 who wants a lighter stream wants to still be at
 * 3:20 afterwards.
 */

test.describe.configure({ mode: "serial" });

test("a worker makes smaller copies and the player can choose one", async ({ browser }) => {
  const admin = await createActor(browser, "quality");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Quality");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  await admin.page.locator('[data-testid="upload-input"]').setInputFiles(FIXTURE_720P);
  await admin.page.waitForSelector('[data-testid="video-card"][data-processing="ready"]', {
    timeout: 180_000,
  });
  await waitForUploadsToSettle(admin.page);

  const videoId = await admin.page
    .locator('a[href*="/videos/"]')
    .first()
    .getAttribute("href")
    .then((href) => href!.split("/videos/")[1].split(/[?#]/)[0]);

  // Playable straight away, with the encode still queued behind it.
  const beforeWorker = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return db.collection("assets").findOne({ _id: video!.currentAssetId });
  });
  expect(beforeWorker?.status).toBe("ready");
  expect(beforeWorker?.renditionStatus).toBe("pending");

  await runTranscodeOnce();

  const afterWorker = await withDb(async (db) =>
    db.collection("assets").findOne({ _id: beforeWorker!._id }),
  );
  expect(afterWorker?.renditionStatus).toBe("done");
  // 720p source: only what is strictly below it gets made.
  expect(afterWorker?.renditions?.map((r: { height: number }) => r.height)).toEqual([480]);

  // --- The picker, and keeping your place across a switch -----------------
  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  const video = admin.page.getByTestId("review-video");
  await expect(video).toBeVisible({ timeout: 30_000 });

  const picker = admin.page.getByTestId("quality-menu");
  await expect(picker).toHaveText(/Original/);

  await video.evaluate((element: HTMLVideoElement) => {
    element.pause();
    element.currentTime = 2.5;
  });

  await picker.click();
  await admin.page.getByRole("menuitem", { name: /^480p/ }).click();

  await expect
    .poll(async () => video.evaluate((element: HTMLVideoElement) => element.videoHeight), {
      timeout: 30_000,
    })
    .toBe(480);

  // The whole point: a switch is not a restart.
  const state = await video.evaluate((element: HTMLVideoElement) => ({
    time: element.currentTime,
    paused: element.paused,
  }));
  expect(state.time).toBeCloseTo(2.5, 1);
  expect(state.paused).toBe(true);
  await expect(picker).toHaveText(/480p/);

  // And back to the master.
  await picker.click();
  await admin.page.getByRole("menuitem", { name: "Original" }).click();
  await expect
    .poll(async () => video.evaluate((element: HTMLVideoElement) => element.videoHeight), {
      timeout: 30_000,
    })
    .toBe(720);
});

test("a source too small to shrink offers no choice at all", async ({ browser }) => {
  const admin = await createActor(browser, "qualitysmall");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Quality Small");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  // The 360p fixture: there is nothing below it on the ladder.
  await admin.page
    .locator('[data-testid="upload-input"]')
    .setInputFiles("src/test/fixtures/sample-5s.mp4");
  await admin.page.waitForSelector('[data-testid="video-card"][data-processing="ready"]', {
    timeout: 180_000,
  });
  await waitForUploadsToSettle(admin.page);
  await runTranscodeOnce();

  const videoId = await admin.page
    .locator('a[href*="/videos/"]')
    .first()
    .getAttribute("href")
    .then((href) => href!.split("/videos/")[1].split(/[?#]/)[0]);

  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(admin.page.getByTestId("review-video")).toBeVisible({ timeout: 30_000 });

  // A control with one option is a dead end, so it is not drawn.
  await expect(admin.page.getByTestId("quality-menu")).toHaveCount(0);
});
