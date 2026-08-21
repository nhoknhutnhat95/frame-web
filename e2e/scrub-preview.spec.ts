import { ObjectId } from "mongodb";
import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  reviewUrl,
  uploadVideo,
  waitForUploadsToSettle,
  withDb,
  workspaceSlugOf,
} from "./phase2-helpers";

/**
 * The frame preview on the timeline.
 *
 * The storyboard is one sprite sheet and a set of numbers saying how to index
 * into it. If those numbers and the sheet ever disagree the preview shows the
 * seam between two frames — which looks like a rendering glitch rather than a
 * wrong number — so this checks the offsets against the geometry rather than
 * only that something appeared.
 */

test.describe.configure({ mode: "serial" });

async function hoverTimelineAt(page: Page, ratio: number) {
  const track = page.getByRole("slider", { name: "Seek" });
  const box = await track.boundingBox();
  if (!box) throw new Error("no timeline");
  const x = box.x + Math.min(box.width - 1, Math.max(1, box.width * ratio));
  await page.mouse.move(x, box.y + box.height / 2);
  return box;
}

test("hovering the timeline shows the frame at that point", async ({ browser }) => {
  const admin = await createActor(browser, "scrubadmin");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Scrub Preview");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  // Processing builds the sheet, so it exists without a backfill.
  const stored = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return db.collection("assets").findOne({ _id: video!.currentAssetId });
  });
  expect(stored?.storyboardKey).toBeTruthy();
  expect(stored?.storyboard).toMatchObject({ columns: expect.any(Number), count: 10 });

  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await hoverTimelineAt(admin.page, 0.5);

  const preview = admin.page.getByTestId("scrub-preview");
  await expect(preview).toBeVisible({ timeout: 30_000 });

  // The offset has to match the cell the index names, or the preview shows the
  // join between two frames.
  const geometry = await preview.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      tile: Number(element.getAttribute("data-tile")),
      backgroundPosition: style.backgroundPosition,
      backgroundSize: style.backgroundSize,
    };
  });

  const { columns, tileWidth, tileHeight, rows } = stored!.storyboard as {
    columns: number;
    rows: number;
    tileWidth: number;
    tileHeight: number;
  };
  // Compared as numbers: a computed style writes "-0px" back as "0px", and
  // negating zero gives -0, which deep equality treats as a different value.
  const pixels = (value: string) => value.split(" ").map((part) => Number.parseFloat(part) || 0);
  const offset = (cells: number, size: number) => -(cells * size) || 0;

  expect(pixels(geometry.backgroundSize)).toEqual([columns * tileWidth, rows * tileHeight]);
  expect(pixels(geometry.backgroundPosition)).toEqual([
    offset(geometry.tile % columns, tileWidth),
    offset(Math.floor(geometry.tile / columns), tileHeight),
  ]);

  // Moving along the bar moves through the sheet.
  const middle = geometry.tile;
  await hoverTimelineAt(admin.page, 0.95);
  await expect(preview).toHaveAttribute("data-tile", String(middle + 4), { timeout: 10_000 });
});

test("the preview stays inside the player at either end", async ({ browser }) => {
  const admin = await createActor(browser, "scrubedge");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Scrub Edges");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(slug, projectId, videoId));

  const preview = admin.page.getByTestId("scrub-preview");
  await hoverTimelineAt(admin.page, 0.5);
  await expect(preview).toBeVisible({ timeout: 30_000 });

  for (const ratio of [0, 1]) {
    const track = await hoverTimelineAt(admin.page, ratio);
    const box = (await preview.boundingBox())!;
    // Hanging off the edge would put half the frame outside the player.
    expect(box.x).toBeGreaterThanOrEqual(track.x - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(track.x + track.width + 1);
  }
});

test("a version with no storyboard still shows the timecode", async ({ browser }) => {
  const admin = await createActor(browser, "scrubnone");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Scrub Fallback");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  // What every version uploaded before storyboards existed looks like, and
  // what one whose ffmpeg run failed looks like too.
  await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    await db
      .collection("assets")
      .updateOne(
        { _id: video!.currentAssetId },
        { $set: { storyboardKey: null, storyboard: null } },
      );
  });

  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await hoverTimelineAt(admin.page, 0.4);

  // No picture, but the timeline is not left saying nothing.
  await expect(admin.page.getByTestId("scrub-preview")).toHaveCount(0);
  await expect(admin.page.getByText(/^\d{2}:\d{2}$/).first()).toBeVisible({ timeout: 10_000 });
});
