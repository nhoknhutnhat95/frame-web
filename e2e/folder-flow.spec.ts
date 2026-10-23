import { statSync } from "node:fs";
import { expect, test, type Locator } from "@playwright/test";
import {
  createActor,
  createProject,
  grantRoles,
  uploadMedia,
  FIXTURE_SCRIPT,
  waitForUploadsToSettle,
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

/** Menu labels tall enough to be on more than one line. */
async function wrappedItems(page: import("@playwright/test").Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[role="menuitem"]')]
      .filter((item) => item.getBoundingClientRect().height > 30)
      .map((item) => (item as HTMLElement).innerText),
  );
}

test("folders hold videos, and both menus offer the same actions", async ({ browser }) => {
  const admin = await createActor(browser, "foldadmin");
  const projectId = await createProject(admin.page, "Folder Flow");
  const board = `/projects/${projectId}`;

  // One asset, so the counts here are about folders rather than about how many
  // cards an upload happens to produce. A cut is a card of its own beside the
  // script it came from, and this test is not about that.
  await admin.page.goto(board);
  await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  // --- Create a folder ----------------------------------------------------
  await admin.page.getByRole("button", { name: "Thư mục mới" }).click();
  await admin.page.getByLabel("Tên").fill("Locations");
  await admin.page.getByRole("button", { name: "Tạo", exact: true }).click();

  const folder = admin.page.getByTestId("folder-card");
  await expect(folder).toHaveCount(1, { timeout: 20_000 });
  await expect(folder).toContainText("0 mục");

  // A second folder of the same name is refused rather than silently made.
  await admin.page.getByRole("button", { name: "Thư mục mới" }).click();
  await admin.page.getByLabel("Tên").fill("locations");
  await admin.page.getByRole("button", { name: "Tạo", exact: true }).click();
  await expect(admin.page.getByText(/đã có một thư mục tên/i)).toBeVisible({ timeout: 15_000 });
  await admin.page.getByRole("button", { name: "Huỷ" }).click();

  // --- The right-click menu and the ⋯ menu must agree ---------------------
  // Scoped to the card under test: the folder above it has a ⋯ button too, and
  // matching the first one on the page compares two different cards' menus.
  async function menusOf(card: import("@playwright/test").Locator) {
    await card.click({ button: "right" });
    const fromRightClick = await admin.page.getByRole("menuitem").allInnerTexts();
    await admin.page.keyboard.press("Escape");

    await card.hover();
    await card.getByRole("button", { name: /^Thao tác với/ }).click();
    const fromDots = await admin.page.getByRole("menuitem").allInnerTexts();
    await admin.page.keyboard.press("Escape");

    return { fromRightClick, fromDots };
  }

  const card = admin.page.getByTestId("video-card").first();
  const videoMenus = await menusOf(card);
  expect(videoMenus.fromRightClick).toEqual(videoMenus.fromDots);
  expect(videoMenus.fromRightClick).toContain("Chuyển tới…");

  const folderMenus = await menusOf(admin.page.getByTestId("folder-card").first());
  expect(folderMenus.fromRightClick).toEqual(folderMenus.fromDots);
  expect(folderMenus.fromRightClick).toEqual(["Đổi tên", "Chuyển tới…", "Xoá"]);

  // --- Move the video in, through the right-click menu ---------------------
  await card.click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Chuyển tới…" }).click();
  await admin.page.getByRole("button", { name: /^Locations/ }).click();
  await admin.page.getByRole("button", { name: "Chuyển", exact: true }).click();

  // The board it left now shows the folder and no loose video.
  await expect(admin.page.getByTestId("video-card")).toHaveCount(0, { timeout: 20_000 });
  await expect(admin.page.getByTestId("folder-card")).toContainText("1 mục");

  // --- And it is inside, still there after a reload ------------------------
  await admin.page.getByTestId("folder-card").click();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  await expect(admin.page.locator('nav[aria-label="Đường dẫn thư mục"]')).toContainText(
    "Locations",
  );

  const inside = admin.page.url();
  await admin.page.reload();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  expect(admin.page.url()).toBe(inside);

  // --- Searching reaches across folders ------------------------------------
  await admin.page.goto(board);
  await admin.page.getByLabel("Tìm nội dung").fill("sample");
  await admin.page.keyboard.press("Enter");
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });

  // --- Leaving the folder by the breadcrumb --------------------------------
  await admin.page.goto(inside);
  await admin.page.getByRole("button", { name: "Tất cả tệp" }).click();
  await expect(admin.page.getByTestId("folder-card")).toHaveCount(1, { timeout: 20_000 });
  await expect(admin.page.getByTestId("video-card")).toHaveCount(0);
});

test("dragging a card into a folder moves it, and is never read as an upload", async ({
  browser,
}) => {
  const admin = await createActor(browser, "folddrag");
  const projectId = await createProject(admin.page, "Folder Drag");
  const board = `/projects/${projectId}`;

  await admin.page.goto(board);
  // One asset: this is about the drag, not about how many cards an upload makes.
  await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  await admin.page.getByRole("button", { name: "Thư mục mới" }).click();
  await admin.page.getByLabel("Tên").fill("Rushes");
  await admin.page.getByRole("button", { name: "Tạo", exact: true }).click();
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
  const source = admin.page.getByTestId("video-card").first();

  // The cursor should carry a chip of the poster, not a snapshot of the whole
  // card. The image itself is composited by the OS and cannot be screenshotted,
  // so watch what the page hands over instead.
  await admin.page.evaluate(() => {
    (window as unknown as { __dragImage?: unknown }).__dragImage = null;
    const original = DataTransfer.prototype.setDragImage;
    DataTransfer.prototype.setDragImage = function (element, x, y) {
      const box = element.getBoundingClientRect();
      (window as unknown as { __dragImage?: unknown }).__dragImage = {
        width: Math.round(box.width),
        height: Math.round(box.height),
        offscreen: box.left < -1000,
      };
      return original.call(this, element, x, y);
    };
  });

  const drop = await dragOnto(source, folder);

  // The folder says it will take it, and says so in words as well as colour.
  await expect(folder).toHaveAttribute("data-drop-target", "true");
  await expect(folder).toContainText("Chuyển vào thư mục");
  // The card it came from steps back so the board shows where it left.
  await expect(source).toHaveAttribute("data-dragging", "true");
  // And the upload overlay stays away: a card is not a file, even though
  // Chrome hands a dragged thumbnail over as an image.
  await expect(admin.page.getByTestId("file-drop-invitation")).toHaveCount(0);

  expect(
    await admin.page.evaluate(() => (window as unknown as { __dragImage?: unknown }).__dragImage),
  ).toEqual({ width: 96, height: 96, offscreen: true });

  await drop();

  await expect(admin.page.getByTestId("video-card")).toHaveCount(0, { timeout: 20_000 });
  await expect(folder).toContainText("1 mục");
  // The bug this replaced: dragging a card reported a skipped upload.
  await expect(admin.page.getByText(/không tải lên được/)).toHaveCount(0);

  // Something that just left the screen is hard to find again, so the
  // confirmation carries the way back to it.
  await expect(admin.page.getByRole("button", { name: "Tới thư mục", exact: true })).toBeVisible();

  // --- And back out, by way of the breadcrumb ------------------------------
  await folder.click();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });

  const leave = await dragOnto(
    admin.page.getByTestId("video-card").first(),
    admin.page.getByRole("button", { name: "Tất cả tệp" }),
  );
  await leave();

  await admin.page.goto(board);
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  await expect(admin.page.getByTestId("folder-card")).toContainText("0 mục");
});

test("the board has its own menu, and a card's menu wins on a card", async ({ browser }) => {
  const admin = await createActor(browser, "foldboard");
  const projectId = await createProject(admin.page, "Board Menu");

  await admin.page.goto(`/projects/${projectId}`);
  await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  // Empty space below the cards.
  await admin.page.mouse.click(1000, 700, { button: "right" });
  await expect(admin.page.getByRole("menuitem")).toHaveText([
    "Tải nội dung lên",
    "Link kịch bản…",
    "Thư mục mới",
  ]);
  await admin.page.keyboard.press("Escape");

  // On a card the two menus must not both open, and the card's must be the one.
  await admin.page.getByTestId("video-card").first().click({ button: "right" });
  const items = await admin.page.getByRole("menuitem").allInnerTexts();
  expect(items).toContain("Tải xuống");
  expect(items).not.toContain("Tải nội dung lên");
  expect(items).not.toContain("Link kịch bản…");
  await expect(admin.page.locator('[data-slot="context-menu-content"]')).toHaveCount(1);

  // No label wraps. The menu used to be sized to whatever opened it, which for
  // a 24px ⋯ button meant a fixed 128px and "Mở ở tab mới" on two lines.
  expect(await wrappedItems(admin.page)).toEqual([]);
  await admin.page.keyboard.press("Escape");

  const card = admin.page.getByTestId("video-card").first();
  await card.hover();
  await card.getByRole("button", { name: /^Thao tác với/ }).click();
  expect(await wrappedItems(admin.page)).toEqual([]);
});

test("a card downloads the file it is showing", async ({ browser }) => {
  const admin = await createActor(browser, "folddl");
  const projectId = await createProject(admin.page, "Tải xuống");

  await admin.page.goto(`/projects/${projectId}`);
  // Only the script, so the card has one version and the menu hands it over
  // without asking which.
  await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  await admin.page.getByTestId("video-card").first().click({ button: "right" });
  const [download] = await Promise.all([
    admin.page.waitForEvent("download", { timeout: 30_000 }),
    admin.page.getByRole("menuitem", { name: "Tải xuống" }).click(),
  ]);

  expect(download.suggestedFilename()).toBe("sample-script.docx");
  const saved = await download.path();
  expect(statSync(saved).size).toBe(statSync(FIXTURE_SCRIPT).size);
});

test("deleting a folder keeps the videos it held", async ({ browser }) => {
  const admin = await createActor(browser, "folddel");
  const projectId = await createProject(admin.page, "Folder Delete");
  const board = `/projects/${projectId}`;

  await admin.page.goto(board);
  await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  await admin.page.getByRole("button", { name: "Thư mục mới" }).click();
  await admin.page.getByLabel("Tên").fill("Temporary");
  await admin.page.getByRole("button", { name: "Tạo", exact: true }).click();
  await expect(admin.page.getByTestId("folder-card")).toHaveCount(1, { timeout: 20_000 });

  await admin.page.getByTestId("video-card").first().click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Chuyển tới…" }).click();
  await admin.page.getByRole("button", { name: /^Temporary/ }).click();
  await admin.page.getByRole("button", { name: "Chuyển", exact: true }).click();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(0, { timeout: 20_000 });

  // The dialog has to say the videos survive, because the opposite assumption
  // is the one that loses work.
  await admin.page.getByTestId("folder-card").click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Xoá" }).click();
  await expect(admin.page.getByRole("alertdialog")).toContainText("được đưa lên một cấp");
  await admin.page.getByRole("button", { name: "Xoá thư mục" }).click();

  await expect(admin.page.getByTestId("folder-card")).toHaveCount(0, { timeout: 20_000 });
  await expect(admin.page.getByTestId("video-card")).toHaveCount(1);
});

test("a client reviewer is not told what a folder holds", async ({ browser }) => {
  const admin = await createActor(browser, "foldowner");
  const client = await createActor(browser, "foldclient");
  const projectId = await createProject(admin.page, "Folder Privacy");
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await admin.page.goto(`/projects/${projectId}`);
  await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  await admin.page.getByRole("button", { name: "Thư mục mới" }).click();
  await admin.page.getByLabel("Tên").fill("Internal");
  await admin.page.getByRole("button", { name: "Tạo", exact: true }).click();
  await expect(admin.page.getByTestId("folder-card")).toHaveCount(1, { timeout: 20_000 });

  await admin.page.getByTestId("video-card").first().click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Chuyển tới…" }).click();
  await admin.page.getByRole("button", { name: /^Internal/ }).click();
  await admin.page.getByRole("button", { name: "Chuyển", exact: true }).click();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(0, { timeout: 20_000 });

  // The script is still in internal review and never reached the client
  // stage, so the folder reports nothing:
  // a count would disclose the very thing the visibility rule withholds.
  await client.page.goto(`/projects/${projectId}`);
  const folder = client.page.getByTestId("folder-card");
  await expect(folder).toHaveCount(1, { timeout: 20_000 });
  await expect(folder).toContainText("0 mục");
  await expect(folder).not.toContainText("MB");

  // And they cannot make or move folders.
  await expect(client.page.getByRole("button", { name: "Thư mục mới" })).toHaveCount(0);
  await folder.click();
  await expect(client.page.getByTestId("video-card")).toHaveCount(0);
});
