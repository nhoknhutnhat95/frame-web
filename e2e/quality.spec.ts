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

  // And back to the master. The previous menu has to have finished closing
  // first: clicking the trigger while it is still open toggles it shut, and
  // under load that is exactly what happened.
  await expect(admin.page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(0);
  await picker.click();
  await admin.page.getByRole("menuitem", { name: "Original" }).click();
  await expect
    .poll(async () => video.evaluate((element: HTMLVideoElement) => element.videoHeight), {
      timeout: 30_000,
    })
    .toBe(720);
});

test("an open page picks the copies up without being reloaded", async ({ browser }) => {
  const admin = await createActor(browser, "qualitylive");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Quality Live");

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

  // Opened while the encode is still queued.
  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  const picker = admin.page.getByTestId("quality-menu");
  await expect(picker).toBeVisible({ timeout: 30_000 });

  await picker.click();
  await expect(admin.page.getByRole("menuitem", { name: /Making smaller versions/ })).toBeVisible();
  await admin.page.keyboard.press("Escape");
  await expect(admin.page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(0);

  // The worker finishes behind its back. Nothing here reloads the page — that
  // is the whole point: before this, the copies only appeared on an F5.
  await runTranscodeOnce();

  await expect
    .poll(
      async () => {
        await picker.click();
        const items = await admin.page.getByRole("menuitem").allInnerTexts();
        await admin.page.keyboard.press("Escape");
        await expect(admin.page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(0);
        return items.some((item) => item.startsWith("480p"));
      },
      { timeout: 45_000, intervals: [3_000] },
    )
    .toBe(true);
});

test("a queue nothing is working on stops claiming to be working", async ({ browser }) => {
  const admin = await createActor(browser, "qualitystalled");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Quality Stalled");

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

  // Queued long ago and never picked up: what a project looks like when nobody
  // is running a worker. Deliberately not running one here.
  await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    await db.collection("assets").updateOne(
      { _id: video!.currentAssetId },
      {
        $set: {
          renditionStatus: "pending",
          renditions: [],
          // Queued an hour ago, not uploaded an hour ago: the wait is measured
          // from when it joined the queue.
          renditionQueuedAt: new Date(Date.now() - 60 * 60_000),
        },
      },
    );
  });

  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(admin.page.getByTestId("review-video")).toBeVisible({ timeout: 30_000 });

  // A spinner here would promise something that is not coming.
  const picker = admin.page.getByTestId("quality-menu");
  await picker.click();
  await expect(admin.page.getByRole("menuitem", { name: /No smaller versions yet/ })).toBeVisible();
  await expect(admin.page.getByRole("menuitem", { name: /Making smaller versions/ })).toHaveCount(
    0,
  );

  // The master is still there to play, which is the whole reason this is only
  // a disappointment and not a failure.
  await expect(admin.page.getByRole("menuitem", { name: "Original" })).toBeVisible();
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
