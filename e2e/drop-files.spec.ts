import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { ObjectId } from "mongodb";
import {
  FIXTURE_AUDIO,
  FIXTURE_IMAGE,
  FIXTURE_MOV,
  createActor,
  createProject,
  withDb,
} from "./phase2-helpers";

/**
 * Files dragged in from the computer (D155).
 *
 * D074 removed this after three versions that passed their test and failed the
 * user: the test fired its events at the one element that accepted them. Every
 * drag here is picked up over one part of the page and let go over another,
 * with real files in a real `DataTransfer`, the way a hand does it.
 */

/** Files as the browser hands them over from the desktop. */
async function fromDesktop(page: Page, files: { file: string; type: string }[]) {
  const entries = files.map(({ file, type }) => ({
    name: path.basename(file),
    type,
    base64: readFileSync(file).toString("base64"),
  }));
  return page.evaluateHandle((list) => {
    const transfer = new DataTransfer();
    for (const entry of list) {
      const bytes = Uint8Array.from(atob(entry.base64), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], entry.name, { type: entry.type }));
    }
    return transfer;
  }, entries);
}

/** Picked up over one thing, carried over another, let go over a third. */
async function dragAcross(
  files: Awaited<ReturnType<typeof fromDesktop>>,
  enter: Locator,
  over: Locator,
  drop: Locator,
) {
  await enter.dispatchEvent("dragenter", { dataTransfer: files });
  await enter.dispatchEvent("dragover", { dataTransfer: files });
  await over.dispatchEvent("dragover", { dataTransfer: files });
  await expect(over.page().getByTestId("file-drop-invitation")).toBeVisible();
  await drop.dispatchEvent("drop", { dataTransfer: files });
}

test("a file dropped anywhere on a project goes up through the dialog", async ({ browser }) => {
  const admin = await createActor(browser, "dropone");
  const projectId = await createProject(admin.page, "Drop One");
  await admin.page.goto(`/projects/${projectId}`);

  const files = await fromDesktop(admin.page, [{ file: FIXTURE_IMAGE, type: "image/jpeg" }]);
  await dragAcross(
    files,
    admin.page.getByRole("navigation", { name: "Đường dẫn" }),
    admin.page.getByRole("tablist").first(),
    admin.page.getByText("Chưa có gì ở đây"),
  );

  await expect(admin.page.getByTestId("file-drop-invitation")).toHaveCount(0);
  const dialog = admin.page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // The box that said the file was being read has given way to the dialog.
  await expect(admin.page.getByTestId("file-reading")).toHaveCount(0);
  await expect(dialog).toContainText("sample-image");
  await dialog.getByRole("button", { name: "Tải lên" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const card = admin.page.locator('[data-testid="video-card"][data-kind="image"]');
  await expect(card).toHaveCount(1, { timeout: 120_000 });
});

test("a video is read before its dialog opens, which then says what was found", async ({
  browser,
}) => {
  const admin = await createActor(browser, "dropmov");
  const projectId = await createProject(admin.page, "Drop Mov");
  await admin.page.goto(`/projects/${projectId}`);

  const files = await fromDesktop(admin.page, [{ file: FIXTURE_MOV, type: "video/quicktime" }]);
  await dragAcross(
    files,
    admin.page.getByText("Chưa có gì ở đây"),
    admin.page.getByRole("navigation", { name: "Đường dẫn" }),
    admin.page.getByRole("tablist").first(),
  );

  // Read first, so the dialog opens already saying it, rather than opening
  // and never hearing what the read found.
  const dialog = admin.page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog).toContainText("Tệp QuickTime (.mov)");
  await expect(admin.page.getByText("Đang đọc tệp…")).toHaveCount(0);
});

test("several files dropped inside a folder go up there together", async ({ browser }) => {
  const admin = await createActor(browser, "dropmany");
  const projectId = await createProject(admin.page, "Drop Many");
  await admin.page.goto(`/projects/${projectId}`);

  await admin.page.getByRole("button", { name: "Thư mục mới" }).click();
  const folderDialog = admin.page.getByRole("dialog");
  await folderDialog.getByLabel("Tên").fill("Tiền kỳ");
  await folderDialog.getByRole("button", { name: "Tạo" }).click();
  await expect(folderDialog).toBeHidden({ timeout: 15_000 });
  await admin.page.getByTestId("folder-card").first().click();
  await admin.page.waitForURL(/folderId=/, { timeout: 20_000 });
  const folderId = new URL(admin.page.url()).searchParams.get("folderId")!;

  const files = await fromDesktop(admin.page, [
    { file: FIXTURE_IMAGE, type: "image/jpeg" },
    { file: FIXTURE_AUDIO, type: "audio/mpeg" },
  ]);
  await dragAcross(
    files,
    admin.page.getByRole("tablist").first(),
    admin.page.getByText("Thư mục này trống"),
    admin.page.getByRole("navigation", { name: "Đường dẫn thư mục" }),
  );

  await expect(admin.page.getByTestId("file-drop-invitation")).toHaveCount(0);
  await expect(
    admin.page.locator('[data-testid="video-card"][data-processing="ready"]'),
  ).toHaveCount(2, { timeout: 180_000 });

  // Filed where the board was looking, not at the top of the project.
  const filed = await withDb((db) =>
    db.collection("videos").countDocuments({
      projectId: new ObjectId(projectId),
      folderId: new ObjectId(folderId),
    }),
  );
  expect(filed).toBe(2);
});

test("a drag that never lands takes its invitation with it", async ({ browser }) => {
  const admin = await createActor(browser, "dropleave");
  const projectId = await createProject(admin.page, "Drop Leave");
  await admin.page.goto(`/projects/${projectId}`);
  const invitation = admin.page.getByTestId("file-drop-invitation");
  const board = admin.page.getByText("Chưa có gì ở đây");
  const files = await fromDesktop(admin.page, [{ file: FIXTURE_IMAGE, type: "image/jpeg" }]);

  // Carried out of the window: gone at once.
  await board.dispatchEvent("dragover", { dataTransfer: files });
  await expect(invitation).toBeVisible();
  await admin.page
    .locator("body")
    .dispatchEvent("dragleave", { dataTransfer: files, clientX: 0, clientY: 0 });
  await expect(invitation).toHaveCount(0);

  // Called off with Escape, which tells the page nothing: gone once the
  // browser stops reporting the drag.
  await board.dispatchEvent("dragover", { dataTransfer: files });
  await expect(invitation).toBeVisible();
  await expect(invitation).toHaveCount(0, { timeout: 3_000 });

  // And nothing went up on the way.
  await expect(admin.page.getByRole("dialog")).toHaveCount(0);
  await expect(admin.page.getByTestId("video-card")).toHaveCount(0);
});
