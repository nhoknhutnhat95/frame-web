import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  grantRoles,
  reviewUrl,
  uploadVideo,
  waitForUploadsToSettle,
  withDb,
  workspaceSlugOf,
} from "./phase2-helpers";

/**
 * The player's settings menu.
 *
 * Quality, speed, guides and zoom all live behind one gear. The part worth
 * driving hardest is zoom, because it transforms the picture — and the
 * annotation overlay is transformed with it, so a stroke has to keep landing
 * where the cursor is. Getting that wrong is invisible until somebody draws.
 */

test.describe.configure({ mode: "serial" });

async function openGear(page: Page) {
  // The previous menu has to be gone first. Clicking the trigger while one is
  // still closing swaps the rows out from under whatever comes next, and the
  // failure reads as "element detached" rather than as a race.
  await expect(page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(0);
  await page.getByTestId("player-settings").click();
  await expect(page.locator('[data-slot="dropdown-menu-content"]').first()).toBeVisible();
}

/**
 * Opens one of the gear's submenus.
 *
 * Radix decides a submenu is wanted from pointer movement, not from a single
 * mouseover, so one `hover()` can leave it shut. Hovering the row and then
 * nudging inside it is what a person's hand does anyway.
 */
async function openSubmenu(page: Page, row: RegExp, item: string) {
  // Hover to put the menu's focus on the row, then open it with the keyboard.
  // Hovering alone is not enough — moving a pointer to a row passes over the
  // rows above it, each of which opens its own submenu on the way, so what ends
  // up on screen depends on the path the cursor took.
  await page.getByRole("menuitem", { name: row }).hover();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitem", { name: item, exact: true })).toBeVisible({
    timeout: 15_000,
  });
}

async function closeMenus(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(0);
}

test("one gear holds quality, speed, guides and zoom", async ({ browser }) => {
  const admin = await createActor(browser, "settings");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Player Settings");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(admin.page.getByTestId("review-video")).toBeVisible({ timeout: 30_000 });

  await openGear(admin.page);
  const rows = await admin.page.getByRole("menuitem").allInnerTexts();
  expect(rows.map((row) => row.split("\n")[0])).toEqual([
    "Quality",
    "Speed",
    "Guides",
    "Zoom",
    "Set frame as thumbnail",
    "Download still",
  ]);

  // Each row shows where it currently stands, so the menu answers before it
  // is opened any further.
  expect(rows.some((row) => row.startsWith("Speed") && row.includes("1×"))).toBe(true);
  expect(rows.some((row) => row.startsWith("Zoom") && row.includes("Fit"))).toBe(true);
  await closeMenus(admin.page);
});

test("zoom moves the picture, from the menu and from the keyboard", async ({ browser }) => {
  const admin = await createActor(browser, "settingszoom");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Player Zoom");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(slug, projectId, videoId));

  const stage = admin.page.getByTestId("video-stage");
  await expect(stage).toHaveAttribute("data-zoom", "fit");

  await openGear(admin.page);
  await openSubmenu(admin.page, /^Zoom/, "Zoom in");
  await admin.page.getByRole("menuitem", { name: "Zoom in", exact: true }).click();
  // Stepping in from a framing lands somewhere visibly larger, not at 100%.
  await expect(stage).toHaveAttribute("data-zoom", "1.5");

  // The menu owns the keyboard while it is open — deliberately, so arrowing
  // through it does not also seek the video — so wait for it to be gone.
  await expect(admin.page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(0);

  for (const [key, expected] of [
    ["y", "fill"],
    ["t", "fit"],
    ["0", "1"],
    ["+", "1.5"],
    ["-", "1"],
  ] as const) {
    await admin.page.keyboard.press(key);
    await expect(stage).toHaveAttribute("data-zoom", expected);
  }
});

test("a stroke lands under the cursor however far the picture is zoomed", async ({ browser }) => {
  const admin = await createActor(browser, "settingsdraw");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Player Draw");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(admin.page.getByTestId("review-video")).toBeVisible({ timeout: 30_000 });

  // Magnified, so the overlay on screen is twice its own coordinate space.
  await admin.page.keyboard.press("0");
  await admin.page.keyboard.press("+");
  await admin.page.keyboard.press("+");
  const stage = admin.page.getByTestId("video-stage");
  await expect(stage).toHaveAttribute("data-zoom", "2");

  await admin.page.getByLabel("Draw on this asset").click();
  await admin.page.getByLabel("Draw Rectangle").click();

  // A small box around the middle of the stage. At 2x the picture overflows
  // the stage, so the middle of one is the middle of the other.
  const box = (await stage.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await admin.page.mouse.move(cx - 40, cy - 30);
  await admin.page.mouse.down();
  await admin.page.mouse.move(cx + 40, cy + 30, { steps: 10 });
  await admin.page.mouse.up();

  await admin.page.getByLabel("Comment", { exact: true }).fill("Zoomed stroke");
  await admin.page.getByRole("button", { name: "Send comment" }).click();
  await expect(admin.page.getByText("Zoomed stroke")).toBeVisible({ timeout: 15_000 });

  // What was actually stored, in the picture's own 0..1 coordinates. Read from
  // the database rather than from the screen: this is the number a reviewer
  // will see the drawing at tomorrow, on someone else's monitor.
  const shape = await withDb(async (db) => {
    const comment = await db.collection("comments").findOne({ body: "Zoomed stroke" });
    return comment?.annotation?.shapes?.[0] as
      | { start: { x: number; y: number }; end: { x: number; y: number } }
      | undefined;
  });

  expect(shape).toBeTruthy();

  // Drawn around the centre, so that is where it has to have been recorded.
  // Without dividing the zoom back out, the same drag lands near the far
  // corner — invisible until somebody opens the comment tomorrow.
  const midpoint = {
    x: (shape!.start.x + shape!.end.x) / 2,
    y: (shape!.start.y + shape!.end.y) / 2,
  };
  expect(midpoint.x).toBeGreaterThan(0.3);
  expect(midpoint.x).toBeLessThan(0.7);
  expect(midpoint.y).toBeGreaterThan(0.3);
  expect(midpoint.y).toBeLessThan(0.7);
});

test("guides draw over the frame and can be turned off again", async ({ browser }) => {
  const admin = await createActor(browser, "settingsguides");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Player Guides");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(admin.page.getByTestId("review-video")).toBeVisible({ timeout: 30_000 });

  await expect(admin.page.getByTestId("stage-guides")).toHaveCount(0);

  await openGear(admin.page);
  await openSubmenu(admin.page, /^Guides/, "Safe areas");
  await admin.page.getByRole("menuitem", { name: "Safe areas", exact: true }).click();

  const guides = admin.page.getByTestId("stage-guides");
  await expect(guides).toHaveAttribute("data-guides", "safe");
  // Action safe and title safe.
  await expect(guides.locator("rect")).toHaveCount(2);

  await openGear(admin.page);
  await openSubmenu(admin.page, /^Guides/, "Off");
  await admin.page.getByRole("menuitem", { name: "Off", exact: true }).click();
  await expect(admin.page.getByTestId("stage-guides")).toHaveCount(0);
});

test("the frame can be saved, and only an editor can put it on the card", async ({ browser }) => {
  const admin = await createActor(browser, "settingsframe");
  const reviewer = await createActor(browser, "settingsreviewer");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Player Frame");
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(admin.page.getByTestId("review-video")).toBeVisible({ timeout: 30_000 });

  await admin.page.getByTestId("review-video").evaluate((video: HTMLVideoElement) => {
    video.currentTime = 2;
  });

  await openGear(admin.page);
  const [download] = await Promise.all([
    admin.page.waitForEvent("download", { timeout: 30_000 }),
    admin.page.getByRole("menuitem", { name: "Download still" }).click(),
  ]);
  // Named for the video and the moment, so a folder of stills stays legible.
  expect(download.suggestedFilename()).toMatch(/sample-5s .*\.png$/);

  await openGear(admin.page);
  await admin.page.getByRole("menuitem", { name: "Set frame as thumbnail" }).click();
  await expect(admin.page.getByText("Thumbnail updated")).toBeVisible({ timeout: 30_000 });

  // A reviewer may watch and may save a still, but the card is not theirs to
  // change — and the row is absent rather than disabled.
  await reviewer.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(reviewer.page.getByTestId("review-video")).toBeVisible({ timeout: 30_000 });
  await openGear(reviewer.page);
  const rows = await reviewer.page.getByRole("menuitem").allInnerTexts();
  expect(rows.some((row) => row.startsWith("Download still"))).toBe(true);
  expect(rows.some((row) => row.startsWith("Set frame as thumbnail"))).toBe(false);
});
