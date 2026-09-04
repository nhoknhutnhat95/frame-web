import { ObjectId } from "mongodb";
import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE,
  FIXTURE_ROTATED,
  reviewUrl,
  uploadMedia,
  waitForUploadsToSettle,
  withDb,
} from "./phase2-helpers";

/**
 * A drawing stays on the part of the picture it was made on.
 *
 * Everything here is measured against the picture as the browser shows it —
 * the element's own `videoWidth` and `videoHeight`, fitted into the stage the
 * way the browser fits it — never against what the database or the overlay
 * believe, because those are what went wrong. A rectangle is drawn at a known
 * fraction of that picture, and the same fraction is read back on screen at
 * other sizes, in fill framing, and on a phone's portrait clip, whose frame is
 * stored sideways and shown upright.
 */

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Picture {
  container: { width: number; height: number };
  video: { width: number; height: number };
  /** The picture as `object-fit: contain` shows it. */
  contain: Box;
  /** The picture as `object-fit: cover` shows it: larger than the stage. */
  cover: Box;
}

/** The stage, the element's own idea of its picture, and both fits, on screen. */
function picture(page: Page): Promise<Picture> {
  return page.evaluate(() => {
    const stage = document.querySelector('[data-testid="video-stage"]')!.getBoundingClientRect();
    const video = document.querySelector<HTMLVideoElement>('[data-testid="review-video"]')!;
    const fitted = (scale: number) => {
      const width = video.videoWidth * scale;
      const height = video.videoHeight * scale;
      return {
        left: stage.left + (stage.width - width) / 2,
        top: stage.top + (stage.height - height) / 2,
        width,
        height,
      };
    };
    const scaleX = stage.width / video.videoWidth;
    const scaleY = stage.height / video.videoHeight;
    return {
      container: { width: stage.width, height: stage.height },
      video: { width: video.videoWidth, height: video.videoHeight },
      contain: fitted(Math.min(scaleX, scaleY)),
      cover: fitted(Math.max(scaleX, scaleY)),
    };
  });
}

/** Where the selected comment's rectangle is on screen, as actually drawn. */
function drawnRect(page: Page): Promise<Box> {
  return page.evaluate(() => {
    const rect = document
      .querySelector('[data-testid="video-stage"] svg rect')!
      .getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  });
}

interface Fraction {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A screen box expressed inside a picture box, 0..1 on each axis. */
function fractionOf(box: Box, within: Box): Fraction {
  return {
    x: (box.left - within.left) / within.width,
    y: (box.top - within.top) / within.height,
    w: box.width / within.width,
    h: box.height / within.height,
  };
}

/** Two pixels of slack on a picture a few hundred pixels wide. */
function expectSamePlace(actual: Fraction, expected: Fraction, where: string) {
  for (const key of ["x", "y", "w", "h"] as const) {
    expect(
      Math.abs(actual[key] - expected[key]),
      `${where}: ${key} is ${actual[key].toFixed(3)}, drawn at ${expected[key].toFixed(3)}`,
    ).toBeLessThan(0.02);
  }
}

/** Off-centre on purpose: the centre lands in the same place whatever the fit. */
const TARGET: Fraction = { x: 0.2, y: 0.2, w: 0.25, h: 0.25 };

/** Draws a rectangle at TARGET of the picture the browser shows, and selects it. */
async function drawAtTarget(page: Page, body: string) {
  await page.getByLabel("Vẽ lên nội dung này").click();
  await page.getByLabel("Vẽ hình chữ nhật").click();
  const { contain } = await picture(page);
  await page.mouse.move(
    contain.left + contain.width * TARGET.x,
    contain.top + contain.height * TARGET.y,
  );
  await page.mouse.down();
  await page.mouse.move(
    contain.left + contain.width * (TARGET.x + TARGET.w),
    contain.top + contain.height * (TARGET.y + TARGET.h),
    { steps: 10 },
  );
  await page.mouse.up();
  await page.getByLabel("Bình luận", { exact: true }).fill(body);
  await page.getByRole("button", { name: "Gửi bình luận" }).click();
  await expect(page.getByText(body)).toBeVisible({ timeout: 15_000 });
  await page.getByText(body).click();
  await expect(page.locator('[data-testid="video-stage"] svg rect')).toBeVisible();
}

/** What was stored: the numbers every other screen will draw from. */
async function storedFraction(body: string): Promise<Fraction> {
  return withDb(async (db) => {
    const comment = await db.collection("comments").findOne({ body });
    const shape = comment!.annotation.shapes[0];
    return {
      x: Math.min(shape.start.x, shape.end.x),
      y: Math.min(shape.start.y, shape.end.y),
      w: Math.abs(shape.end.x - shape.start.x),
      h: Math.abs(shape.end.y - shape.start.y),
    };
  });
}

async function openVideo(page: Page, projectId: string, fixture: string): Promise<string> {
  await page.goto(`/projects/${projectId}`);
  const videoId = await uploadMedia(page, fixture);
  await waitForUploadsToSettle(page);
  await page.goto(reviewUrl(projectId, videoId));
  await expect(page.getByTestId("review-video")).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(
    () => document.querySelector<HTMLVideoElement>('[data-testid="review-video"]')!.videoWidth > 0,
  );
  return videoId;
}

async function resized(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(600);
}

// Uploads share the transcode worker; one at a time keeps them under the clock.
test.describe.configure({ mode: "serial" });

test("a drawing stays where it was made at phone, tablet and desktop widths", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const admin = await createActor(browser, "alignwidths");
  const projectId = await createProject(admin.page, "Align Widths");
  await openVideo(admin.page, projectId, FIXTURE);

  await drawAtTarget(admin.page, "Widths probe");
  expectSamePlace(await storedFraction("Widths probe"), TARGET, "stored");

  for (const [width, height] of [
    [1920, 1080],
    [768, 1024],
    [375, 812],
    [1280, 900],
  ] as const) {
    await resized(admin.page, width, height);
    const { contain } = await picture(admin.page);
    expectSamePlace(fractionOf(await drawnRect(admin.page), contain), TARGET, `${width}x${height}`);
  }
});

test("a drawing stays on the picture in fill framing, whatever shape the stage is", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const admin = await createActor(browser, "alignfill");
  const projectId = await createProject(admin.page, "Align Fill");
  await openVideo(admin.page, projectId, FIXTURE);
  // A tall stage, still wide enough to keep the comment panel beside it: the
  // 16:9 picture is letterboxed in fit and cropped hard in fill, so the two
  // fits disagree as much as they can.
  await resized(admin.page, 1100, 1300);

  await drawAtTarget(admin.page, "Fill probe");
  const stored = await storedFraction("Fill probe");
  expectSamePlace(stored, TARGET, "stored");

  await admin.page.keyboard.press("y");
  await expect(admin.page.getByTestId("video-stage")).toHaveAttribute("data-zoom", "fill");
  await admin.page.waitForTimeout(300);

  // Measured against the cropped picture now, which is what is on screen.
  // While the overlay still mapped through the letterboxed rectangle, this
  // read 0.40 across and 0.09 wide: the same stroke, on a different picture.
  for (const [width, height] of [
    [1100, 1300],
    [1920, 1080],
    [375, 812],
  ] as const) {
    await resized(admin.page, width, height);
    const { cover } = await picture(admin.page);
    expectSamePlace(
      fractionOf(await drawnRect(admin.page), cover),
      stored,
      `fill ${width}x${height}`,
    );
  }
});

test("a phone's portrait clip is read upright, and drawn on upright", async ({ browser }) => {
  test.setTimeout(240_000);
  const admin = await createActor(browser, "alignportrait");
  const projectId = await createProject(admin.page, "Align Portrait");
  const videoId = await openVideo(admin.page, projectId, FIXTURE_ROTATED);

  // ffprobe says 640×360 and a quarter turn; the browser shows 360×640. The
  // probe has to hand on what is shown, or the asset is landscape on paper.
  const asset = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return db.collection("assets").findOne({ _id: video!.currentAssetId });
  });
  expect([asset?.width, asset?.height]).toEqual([360, 640]);
  expect((await picture(admin.page)).video).toEqual({ width: 360, height: 640 });

  // Drawn at TARGET of the upright picture, it has to be stored as TARGET.
  // Through the sideways rectangle it was stored at 0.36 across and 0.05 down.
  await drawAtTarget(admin.page, "Portrait probe");
  expectSamePlace(await storedFraction("Portrait probe"), TARGET, "stored");

  for (const [width, height] of [
    [1920, 1080],
    [768, 1024],
    [375, 812],
  ] as const) {
    await resized(admin.page, width, height);
    const { contain } = await picture(admin.page);
    expectSamePlace(fractionOf(await drawnRect(admin.page), contain), TARGET, `${width}x${height}`);
  }
});

test("the overlay trusts the picture on screen over the numbers in the database", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const admin = await createActor(browser, "alignstale");
  const projectId = await createProject(admin.page, "Align Stale");
  const videoId = await openVideo(admin.page, projectId, FIXTURE_ROTATED);

  // Rows written before the probe knew about rotation say this clip is
  // landscape; so does a rendition served in place of a turned master, whose
  // encoder turned the frame for real. The element knows what it is showing.
  await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    await db
      .collection("assets")
      .updateOne({ _id: video!.currentAssetId }, { $set: { width: 640, height: 360 } });
  });
  await admin.page.reload();
  await expect(admin.page.getByTestId("review-video")).toBeVisible({ timeout: 30_000 });
  await admin.page.waitForFunction(
    () => document.querySelector<HTMLVideoElement>('[data-testid="review-video"]')!.videoWidth > 0,
  );

  await drawAtTarget(admin.page, "Stale probe");
  expectSamePlace(await storedFraction("Stale probe"), TARGET, "stored");
});
