import { ObjectId } from "mongodb";
import { expect, test, type Page } from "@playwright/test";
import {
  cardById,
  createActor,
  createProject,
  uploadVideo,
  waitForUploadsToSettle,
  withDb,
} from "./phase2-helpers";

/**
 * A dialog opens clean, however the last one was closed.
 *
 * There are two ways out of every dialog here and they did not meet. Radix
 * calls the dialog's own `onOpenChange` when it closes itself — Escape, the
 * overlay, the X — while a footer button sets the parent's state directly and
 * reaches nothing else. Anything cleaned up in that handler was therefore
 * cleaned up only for the way out that nobody takes.
 *
 * The invite dialog was reported; these three came out of reading the rest for
 * the same shape. Each one holds something that belongs to one person or one
 * thing, and offered it again for another: a password, an unsaved edit, a
 * destination folder. The state lives in components that stay mounted between
 * opens, so nothing resets it on its own.
 */

test.describe.configure({ mode: "serial" });

/** There is no way into administration until somebody is already an admin. */
async function makeAdministrator(userId: string): Promise<void> {
  await withDb(async (db) => {
    await db
      .collection("user")
      .updateOne(
        {
          $or: [
            { id: userId },
            ...(ObjectId.isValid(userId) ? [{ _id: new ObjectId(userId) }] : []),
          ],
        },
        { $set: { isAdmin: true } },
      );
  });
}

/** Opens a card's menu and picks one of its actions. */
async function cardAction(page: Page, videoId: string, action: string) {
  await cardById(page, videoId)
    .getByRole("button", { name: /^Thao tác với/ })
    .click();
  await page.getByRole("menuitem", { name: action }).click();
}

test("a password typed for one person never reaches the next person's dialog", async ({
  browser,
}) => {
  const admin = await createActor(browser, "pwadmin");
  const one = await createActor(browser, "pwone");
  const two = await createActor(browser, "pwtwo");
  await makeAdministrator(admin.userId);

  await admin.page.goto("/admin");
  await expect(
    admin.page.getByRole("button", { name: `Đặt mật khẩu mới cho ${one.account.name}` }),
  ).toBeVisible({ timeout: 20_000 });

  // Typed for one person, then abandoned through the footer.
  await admin.page
    .getByRole("button", { name: `Đặt mật khẩu mới cho ${one.account.name}` })
    .click();
  const first = admin.page.getByRole("dialog");
  await first.getByLabel("Mật khẩu").fill("KhongPhaiCuaHo1!");
  await first.getByRole("button", { name: "Huỷ" }).click();
  await expect(admin.page.getByRole("dialog")).toHaveCount(0);

  // The next person's dialog is empty, and cannot be submitted by accident.
  await admin.page
    .getByRole("button", { name: `Đặt mật khẩu mới cho ${two.account.name}` })
    .click();
  const second = admin.page.getByRole("dialog");
  await expect(second).toContainText(two.account.name);
  await expect(second.getByLabel("Mật khẩu")).toHaveValue("");
  await expect(second.getByRole("button", { name: "Đặt mật khẩu" })).toBeDisabled();
});

test("an abandoned edit is not waiting the next time the settings open", async ({ browser }) => {
  const admin = await createActor(browser, "settingsreset");
  const projectId = await createProject(admin.page, "Settings Reset");
  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await cardAction(admin.page, videoId, "Sửa thông tin");
  const first = admin.page.getByRole("dialog");
  await first.getByLabel("Tiêu đề").fill("Tên gõ dở rồi bỏ");
  await first.getByRole("button", { name: "Huỷ" }).click();
  await expect(admin.page.getByRole("dialog")).toHaveCount(0);

  // Not saved, so not shown again — and not sitting under a "Lưu" button.
  await cardAction(admin.page, videoId, "Sửa thông tin");
  await expect(admin.page.getByRole("dialog").getByLabel("Tiêu đề")).not.toHaveValue(
    "Tên gõ dở rồi bỏ",
  );
});

test("an abandoned destination is not still picked the next time", async ({ browser }) => {
  const admin = await createActor(browser, "movereset");
  const projectId = await createProject(admin.page, "Move Reset");
  await admin.page.goto(`/projects/${projectId}`);

  await admin.page.getByRole("button", { name: "Thư mục mới" }).click();
  await admin.page.getByLabel("Tên").fill("Chỗ khác");
  await admin.page.getByRole("button", { name: "Tạo", exact: true }).click();
  await expect(admin.page.getByTestId("folder-card")).toHaveCount(1, { timeout: 20_000 });

  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await cardAction(admin.page, videoId, "Chuyển tới…");
  const first = admin.page.getByRole("dialog");
  await first.getByRole("button", { name: "Chỗ khác" }).click();
  await expect(first.getByRole("button", { name: "Chỗ khác" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await first.getByRole("button", { name: "Huỷ" }).click();
  await expect(admin.page.getByRole("dialog")).toHaveCount(0);

  // Back on where the thing actually is, not on where it nearly went.
  await cardAction(admin.page, videoId, "Chuyển tới…");
  const second = admin.page.getByRole("dialog");
  await expect(second.getByRole("button", { name: "Chỗ khác" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(second.getByRole("button", { name: "Thư mục gốc" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
