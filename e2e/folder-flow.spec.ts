import { expect, test, type Locator } from "@playwright/test";
import {
  createActor,
  createProject,
  grantRoles,
  uploadVideo,
  waitForUploadsToSettle,
  workspaceSlugOf,
} from "./phase2-helpers";

/**
 * Organising a project into folders.
 *
 * The parts worth driving through the browser rather than the service tests:
 * that a folder is reachable and leavable, that a move survives a reload, that
 * the two menus on a card agree, that dragging a card is a move rather than an
 * upload, and that a client reviewer is not told how much is inside a folder
 * they cannot open.
 */

test.describe.configure({ mode: "serial" });

test("folders hold videos, and both menus offer the same actions", async ({ browser }) => {
  const admin = await createActor(browser, "foldadmin");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Folder Flow");
  const board = `/w/${slug}/projects/${projectId}`;

  await admin.page.goto(board);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  // --- Create a folder ----------------------------------------------------
  await admin.page.getByRole("button", { name: "New folder" }).click();
  await admin.page.getByLabel("Name").fill("Locations");
  await admin.page.getByRole("button", { name: "Create", exact: true }).click();

  const folder = admin.page.getByTestId("folder-card");
  await expect(folder).toHaveCount(1, { timeout: 20_000 });
  await expect(folder).toContainText("0 Items");

  // A second folder of the same name is refused rather than silently made.
  await admin.page.getByRole("button", { name: "New folder" }).click();
  await admin.page.getByLabel("Name").fill("locations");
  await admin.page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(admin.page.getByText(/already here/i)).toBeVisible({ timeout: 15_000 });
  await admin.page.getByRole("button", { name: "Cancel" }).click();

  // --- The right-click menu and the ⋯ menu must agree ---------------------
  // Scoped to the card under test: the folder above it has a ⋯ button too, and
  // matching the first one on the page compares two different cards' menus.
  async function menusOf(card: import("@playwright/test").Locator) {
    await card.click({ button: "right" });
    const fromRightClick = await admin.page.getByRole("menuitem").allInnerTexts();
    await admin.page.keyboard.press("Escape");

    await card.hover();
    await card.getByRole("button", { name: /^Actions for/ }).click();
    const fromDots = await admin.page.getByRole("menuitem").allInnerTexts();
    await admin.page.keyboard.press("Escape");

    return { fromRightClick, fromDots };
  }

  const card = admin.page.getByTestId("video-card").first();
  const videoMenus = await menusOf(card);
  expect(videoMenus.fromRightClick).toEqual(videoMenus.fromDots);
  expect(videoMenus.fromRightClick).toContain("Move to…");

  const folderMenus = await menusOf(admin.page.getByTestId("folder-card").first());
  expect(folderMenus.fromRightClick).toEqual(folderMenus.fromDots);
  expect(folderMenus.fromRightClick).toEqual(["Rename", "Move to…", "Delete"]);

  // --- Move the video in, through the right-click menu ---------------------
  await card.click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Move to…" }).click();
  await admin.page.getByRole("button", { name: /^Locations/ }).click();
  await admin.page.getByRole("button", { name: "Move", exact: true }).click();

  // The board it left now shows the folder and no loose video.
  await expect(admin.page.getByTestId("video-card")).toHaveCount(0, { timeout: 20_000 });
  await expect(admin.page.getByTestId("folder-card")).toContainText("1 Item");

  // --- And it is inside, still there after a reload ------------------------
  await admin.page.getByTestId("folder-card").click();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  await expect(admin.page.locator('nav[aria-label="Folder path"]')).toContainText("Locations");

  const inside = admin.page.url();
  await admin.page.reload();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  expect(admin.page.url()).toBe(inside);

  // --- Searching reaches across folders ------------------------------------
  await admin.page.goto(board);
  await admin.page.getByLabel("Search videos").fill("sample");
  await admin.page.keyboard.press("Enter");
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });

  // --- Leaving the folder by the breadcrumb --------------------------------
  await admin.page.goto(inside);
  await admin.page.getByRole("button", { name: "All files" }).click();
  await expect(admin.page.getByTestId("folder-card")).toHaveCount(1, { timeout: 20_000 });
  await expect(admin.page.getByTestId("video-card")).toHaveCount(0);
});

test("dragging a card into a folder moves it, and is never read as an upload", async ({
  browser,
}) => {
  const admin = await createActor(browser, "folddrag");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Folder Drag");
  const board = `/w/${slug}/projects/${projectId}`;

  await admin.page.goto(board);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await admin.page.getByRole("button", { name: "New folder" }).click();
  await admin.page.getByLabel("Name").fill("Rushes");
  await admin.page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(admin.page.getByTestId("folder-card")).toHaveCount(1, { timeout: 20_000 });

  /** A real mouse drag, so the browser's own drag machinery runs. */
  async function dragOnto(source: Locator, target: Locator) {
    const box = await target.boundingBox();
    if (!box) throw new Error("drop target has no box");
    await source.hover();
    await admin.page.mouse.down();
    await admin.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 });
    await admin.page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2, { steps: 5 });
    return async () => {
      await admin.page.mouse.up();
    };
  }

  // --- Into the folder -----------------------------------------------------
  const folder = admin.page.getByTestId("folder-card").first();
  const drop = await dragOnto(admin.page.getByTestId("video-card").first(), folder);

  // The folder says it will take it, and the upload overlay stays away: a card
  // is not a file, and Chrome hands a dragged thumbnail over as an image.
  await expect(folder).toHaveAttribute("data-drop-target", "true");
  await expect(admin.page.getByText("Drop to create a new video")).toHaveCount(0);
  await drop();

  await expect(admin.page.getByTestId("video-card")).toHaveCount(0, { timeout: 20_000 });
  await expect(folder).toContainText("1 Item");
  // The bug this replaced: dragging a card reported a skipped upload.
  await expect(admin.page.getByText(/file skipped/i)).toHaveCount(0);

  // --- And back out, by way of the breadcrumb ------------------------------
  await folder.click();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });

  const leave = await dragOnto(
    admin.page.getByTestId("video-card").first(),
    admin.page.getByRole("button", { name: "All files" }),
  );
  await leave();

  await admin.page.goto(board);
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  await expect(admin.page.getByTestId("folder-card")).toContainText("0 Items");
});

test("deleting a folder keeps the videos it held", async ({ browser }) => {
  const admin = await createActor(browser, "folddel");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Folder Delete");
  const board = `/w/${slug}/projects/${projectId}`;

  await admin.page.goto(board);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await admin.page.getByRole("button", { name: "New folder" }).click();
  await admin.page.getByLabel("Name").fill("Temporary");
  await admin.page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(admin.page.getByTestId("folder-card")).toHaveCount(1, { timeout: 20_000 });

  await admin.page.getByTestId("video-card").first().click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Move to…" }).click();
  await admin.page.getByRole("button", { name: /^Temporary/ }).click();
  await admin.page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(0, { timeout: 20_000 });

  // The dialog has to say the videos survive, because the opposite assumption
  // is the one that loses work.
  await admin.page.getByTestId("folder-card").click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(admin.page.getByRole("alertdialog")).toContainText("move up one level");
  await admin.page.getByRole("button", { name: "Delete folder" }).click();

  await expect(admin.page.getByTestId("folder-card")).toHaveCount(0, { timeout: 20_000 });
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1);
});

test("a client reviewer is not told what a folder holds", async ({ browser }) => {
  const admin = await createActor(browser, "foldowner");
  const client = await createActor(browser, "foldclient");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Folder Privacy");
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await admin.page.getByRole("button", { name: "New folder" }).click();
  await admin.page.getByLabel("Name").fill("Internal");
  await admin.page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(admin.page.getByTestId("folder-card")).toHaveCount(1, { timeout: 20_000 });

  await admin.page.getByTestId("video-card").first().click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Move to…" }).click();
  await admin.page.getByRole("button", { name: /^Internal/ }).click();
  await admin.page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(0, { timeout: 20_000 });

  // The draft never reached the client stage, so the folder reports nothing:
  // a count would disclose the very thing the visibility rule withholds.
  await client.page.goto(`/w/${slug}/projects/${projectId}`);
  const folder = client.page.getByTestId("folder-card");
  await expect(folder).toHaveCount(1, { timeout: 20_000 });
  await expect(folder).toContainText("0 Items");
  await expect(folder).not.toContainText("MB");

  // And they cannot make or move folders.
  await expect(client.page.getByRole("button", { name: "New folder" })).toHaveCount(0);
  await folder.click();
  await expect(client.page.getByTestId("video-card")).toHaveCount(0);
});
