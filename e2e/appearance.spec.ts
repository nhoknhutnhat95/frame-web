import { expect, test, type Page } from "@playwright/test";
import { createActor, createProject, uploadVideo, waitForUploadsToSettle } from "./phase2-helpers";

/**
 * The Appearance panel.
 *
 * Every control here changes something real, so each is checked by measuring
 * the board rather than by the control looking pressed. The settings follow the
 * person, not the link — except flattening, which changes which videos are
 * fetched and so travels in the URL.
 */

test.describe.configure({ mode: "serial" });

async function openAppearance(page: Page) {
  // Exact: the account button is labelled with the actor's name, which in this
  // spec contains the word too.
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
}

async function closePanel(page: Page) {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
}

/** The thumbnail box, which is what every shape setting moves. */
async function mediaBox(page: Page) {
  const box = await page
    .getByTestId("video-card")
    .first()
    .locator("[data-scrubbing]")
    .boundingBox();
  if (!box) throw new Error("no thumbnail");
  return box;
}

test("card size and shape change the board and survive a reload", async ({ browser }) => {
  const admin = await createActor(browser, "appearance");
  const projectId = await createProject(admin.page, "Appearance");

  await admin.page.goto(`/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.reload();

  const medium = await mediaBox(admin.page);

  await openAppearance(admin.page);
  await admin.page.getByRole("radio", { name: "Large" }).click();
  await closePanel(admin.page);
  const large = await mediaBox(admin.page);
  expect(large.width).toBeGreaterThan(medium.width);

  await openAppearance(admin.page);
  await admin.page.getByRole("radio", { name: "Small" }).click();
  await closePanel(admin.page);
  expect((await mediaBox(admin.page)).width).toBeLessThan(medium.width);

  // Shape is the ratio of the box, not just its size.
  await openAppearance(admin.page);
  await admin.page.getByRole("radio", { name: "Vuông" }).click();
  await closePanel(admin.page);
  const square = await mediaBox(admin.page);
  expect(square.width / square.height).toBeCloseTo(1, 1);

  await openAppearance(admin.page);
  await admin.page.getByRole("radio", { name: "Dọc" }).click();
  await closePanel(admin.page);
  const portrait = await mediaBox(admin.page);
  expect(portrait.width / portrait.height).toBeCloseTo(9 / 16, 1);

  // It is a personal setting, so it is still there next time.
  await admin.page.reload();
  const afterReload = await mediaBox(admin.page);
  expect(afterReload.width / afterReload.height).toBeCloseTo(9 / 16, 1);
});

test("fit and fill decide whether the thumbnail crops", async ({ browser }) => {
  const admin = await createActor(browser, "appearancefit");
  const projectId = await createProject(admin.page, "Appearance Fit");

  await admin.page.goto(`/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.reload();

  const poster = admin.page.getByTestId("video-card").first().locator("img").first();
  const fitOf = () => poster.evaluate((element) => getComputedStyle(element).objectFit);

  // Fitting is the default, because a thumbnail that crops misstates the frame.
  expect(await fitOf()).toBe("contain");

  await openAppearance(admin.page);
  await admin.page.getByLabel("Cách vừa ảnh").click();
  await admin.page.getByRole("option", { name: "Lấp đầy" }).click();
  await closePanel(admin.page);
  expect(await fitOf()).toBe("cover");
});

test("list layout puts a card on a row, and hiding info keeps its menu", async ({ browser }) => {
  const admin = await createActor(browser, "appearancelist");
  const projectId = await createProject(admin.page, "Appearance List");

  await admin.page.goto(`/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.reload();

  const card = admin.page.getByTestId("video-card").first();
  const asGrid = (await card.boundingBox())!;

  await openAppearance(admin.page);
  await admin.page.getByRole("radio", { name: "Danh sách" }).click();
  await closePanel(admin.page);

  const asRow = (await card.boundingBox())!;
  expect(asRow.width).toBeGreaterThan(asGrid.width * 2);
  expect(asRow.height).toBeLessThan(asGrid.height);

  // Turning the text off must not take the menu with it: the actions would
  // then only be reachable by right-clicking, which nobody is told about.
  await openAppearance(admin.page);
  await admin.page.getByLabel("Hiện thông tin thẻ").click();
  await closePanel(admin.page);

  await card.hover();
  const dots = card.getByRole("button", { name: /^Actions for/ });
  await expect(dots).toBeVisible();
  await dots.click();
  await expect(admin.page.getByRole("menuitem", { name: "Mở", exact: true })).toBeVisible();
});

test("flattening folders shows everything at once, and says so in the URL", async ({ browser }) => {
  const admin = await createActor(browser, "appearanceflat");
  const projectId = await createProject(admin.page, "Appearance Flatten");
  const board = `/projects/${projectId}`;

  await admin.page.goto(board);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await admin.page.getByRole("button", { name: "Thư mục mới" }).click();
  await admin.page.getByLabel("Tên").fill("Rushes");
  await admin.page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(admin.page.getByTestId("folder-card")).toHaveCount(1, { timeout: 20_000 });

  // The board holds two cards: the script, and the cut made from it. Each asset
  // is its own card now, so filing one away leaves the other where it was.
  await expect(admin.page.getByTestId("video-card")).toHaveCount(2, { timeout: 20_000 });

  for (let moved = 0; moved < 2; moved += 1) {
    await admin.page.getByTestId("video-card").first().click({ button: "right" });
    await admin.page.getByRole("menuitem", { name: "Chuyển tới…" }).click();
    await admin.page.getByRole("button", { name: /^Rushes/ }).click();
    await admin.page.getByRole("button", { name: "Move", exact: true }).click();
    await expect(admin.page.getByTestId("video-card")).toHaveCount(1 - moved, { timeout: 20_000 });
  }

  await openAppearance(admin.page);
  await admin.page.getByLabel("Gộp phẳng thư mục").click();
  await closePanel(admin.page);

  // Everything in the project at once, and the folder chrome steps aside.
  await expect(admin.page.getByTestId("video-card")).toHaveCount(2, { timeout: 20_000 });
  await expect(admin.page.getByTestId("folder-card")).toHaveCount(0);
  // In the URL, not in storage: it changes what is fetched, so a link carries it.
  expect(admin.page.url()).toContain("flatten=1");

  await admin.page.reload();
  await expect(admin.page.getByTestId("video-card")).toHaveCount(2, { timeout: 20_000 });
});
