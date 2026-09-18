import { ObjectId } from "mongodb";
import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  reviewUrl,
  uploadVideo,
  waitForUploadsToSettle,
  withDb,
} from "./phase2-helpers";

/**
 * Hovering, now that there is no frame strip (D137).
 *
 * The timeline used to show a frame from the storyboard under the cursor, and
 * a card's thumbnail flicked through the same frames as the pointer crossed
 * it. Both are gone: the timeline shows the time alone, a card keeps its
 * poster, and nothing asks the server for a sheet of frames — not even for a
 * version that still carries one from before.
 */

test.describe.configure({ mode: "serial" });

async function hoverTimelineAt(page: Page, ratio: number) {
  const track = page.getByRole("slider", { name: "Tua" });
  const box = await track.boundingBox();
  if (!box) throw new Error("no timeline");
  const x = box.x + Math.min(box.width - 1, Math.max(1, box.width * ratio));
  await page.mouse.move(x, box.y + box.height / 2);
}

test("hovering a card and the timeline shows the poster and the time, and fetches no frames", async ({
  browser,
}) => {
  const admin = await createActor(browser, "noframes");
  const projectId = await createProject(admin.page, "No Frames");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  // Nothing is made on the way in any more, and there is no route to ask for it.
  const assetId = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    const asset = await db.collection("assets").findOne({ _id: video!.currentAssetId });
    expect(asset).not.toHaveProperty("storyboardKey");
    expect(asset).not.toHaveProperty("storyboard");
    return asset!._id;
  });
  const route = await admin.page.request.get(`/api/assets/${assetId.toHexString()}/storyboard`);
  expect(route.status()).toBe(404);

  // A version uploaded before the strip went still has one on record. Nothing
  // may read it, so it is put back here and the screens must not notice.
  await withDb(async (db) => {
    await db.collection("assets").updateOne(
      { _id: assetId },
      {
        $set: {
          storyboardKey: "legacy/storyboard.jpg",
          storyboard: {
            columns: 10,
            rows: 1,
            count: 10,
            intervalMs: 500,
            tileWidth: 160,
            tileHeight: 90,
          },
        },
      },
    );
  });

  const asked: string[] = [];
  admin.page.on("request", (request) => {
    if (request.url().includes("storyboard")) asked.push(request.url());
  });

  // Sweeping across the card used to scrub it; now the poster simply stays.
  await admin.page.goto(`/projects/${projectId}`);
  const poster = admin.page.getByTestId("video-card").first().locator("img").first();
  const thumb = (await poster.boundingBox())!;
  for (const ratio of [0.1, 0.5, 0.9]) {
    await admin.page.mouse.move(thumb.x + thumb.width * ratio, thumb.y + thumb.height / 2);
  }
  await expect(poster).toBeVisible();

  // The timeline still says where the cursor is, in words.
  await admin.page.goto(reviewUrl(projectId, videoId));
  await hoverTimelineAt(admin.page, 0.4);
  const time = admin.page.getByTestId("hover-time");
  await expect(time).toBeVisible({ timeout: 10_000 });
  await expect(time).toHaveText(/^\d{2}:\d{2}$/);

  expect(asked).toEqual([]);
});

test("the time stays over the bar at either end", async ({ browser }) => {
  const admin = await createActor(browser, "hovertimeedge");
  const projectId = await createProject(admin.page, "Hover Time Edges");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(projectId, videoId));

  const track = (await admin.page.getByRole("slider", { name: "Tua" }).boundingBox())!;
  const time = admin.page.getByTestId("hover-time");

  // Centred on the cursor, it hung half off the player at each end — over the
  // sidebar at the start and the comment panel at the end.
  for (const ratio of [0, 1]) {
    await hoverTimelineAt(admin.page, ratio);
    await expect(time).toBeVisible({ timeout: 10_000 });
    const box = (await time.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(track.x - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(track.x + track.width + 1);
  }
});
