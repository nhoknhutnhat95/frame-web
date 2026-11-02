import { expect, test } from "@playwright/test";
import {
  cardOfKind,
  createActor,
  createProject,
  FIXTURE_SCRIPT,
  signInAs,
  uploadMedia,
  waitForUploadsToSettle,
  withDb,
} from "./phase2-helpers";
import { makeAccount, type TestAccount } from "./helpers";

/**
 * What a client's account starts is the team's to open (D160).
 *
 * An administrator marks an account as a client's. Every project it starts is
 * then open to every account that is not a client's — listed, opened and
 * downloaded from without anybody being invited — while other clients see none
 * of it, and taking the mark off closes it again.
 */

/** Flips the flag directly: there is no way in until the first one exists. */
async function makeAdministrator(userId: string): Promise<void> {
  await withDb(async (db) => {
    const { ObjectId } = await import("mongodb");
    await db
      .collection("user")
      .updateOne({ _id: ObjectId.createFromHexString(userId) }, { $set: { isAdmin: true } });
  });
}

/** The project's own route, asked as whoever the page is signed in as. */
async function projectStatus(page: import("@playwright/test").Page, projectId: string) {
  return page.evaluate(async (id) => (await fetch(`/api/projects/${id}`)).status, projectId);
}

test("a client's project opens to the team, and to no other client", async ({ browser }) => {
  const client: TestAccount = makeAccount("d160khach");

  try {
    // Marked as it is made, on the administration screen.
    const admin = await createActor(browser, "d160admin");
    await makeAdministrator(admin.userId);
    await admin.page.goto("/admin");
    await expect(admin.page.getByTestId("admin-screen")).toBeVisible({ timeout: 20_000 });

    await admin.page.getByRole("button", { name: "Người dùng mới" }).click();
    const dialog = admin.page.getByRole("dialog");
    await dialog.getByLabel("Họ tên").fill(client.name);
    await dialog.getByLabel("Tên đăng nhập").fill(client.username);
    await dialog.getByLabel("Mật khẩu", { exact: true }).fill(client.password);
    await dialog.getByRole("checkbox", { name: "Đây là tài khoản khách hàng" }).click();
    await dialog.getByRole("button", { name: "Tạo" }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });

    const row = admin.page.getByTestId("admin-user-row").filter({ hasText: client.username });
    await expect(row.getByText("Khách hàng", { exact: true })).toBeVisible({ timeout: 20_000 });

    // The client starts a project and puts something in it.
    const clientPage = await signInAs(browser, client);
    const name = `Tư liệu khách ${Date.now().toString(36)}`;
    const projectId = await createProject(clientPage, name);
    await uploadMedia(clientPage, FIXTURE_SCRIPT);
    await waitForUploadsToSettle(clientPage);

    // Somebody on the team, never invited, finds it labelled as a client's…
    const staff = await createActor(browser, "d160staff");
    await staff.page.goto("/projects");
    await expect(staff.page.getByText(name)).toBeVisible({ timeout: 20_000 });
    await expect(staff.page.getByText("Khách hàng", { exact: true })).toHaveCount(1);

    // …opens it, and downloads what is in it.
    await staff.page.getByText(name).click();
    await staff.page.waitForURL(new RegExp(`/projects/${projectId}`), { timeout: 30_000 });
    await expect(cardOfKind(staff.page, "script")).toBeVisible({ timeout: 20_000 });
    await cardOfKind(staff.page, "script").click({ button: "right" });
    // To watch and download: nothing on the menu adds to it.
    await expect(staff.page.getByRole("menuitem", { name: "Tải lên bản mới" })).toHaveCount(0);
    const [download] = await Promise.all([
      staff.page.waitForEvent("download", { timeout: 30_000 }),
      staff.page.getByRole("menuitem", { name: "Tải xuống" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("sample-script.docx");

    // Another client sees none of it, listed or asked for by id.
    const other = makeAccount("d160khac");
    await admin.page.evaluate(
      async (body) => {
        const response = await fetch("/api/admin/users", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error(await response.text());
      },
      { ...other, isAdmin: false, isClient: true },
    );
    const otherPage = await signInAs(browser, other);
    await expect(otherPage.getByText(name)).toHaveCount(0);
    expect(await projectStatus(otherPage, projectId)).toBe(404);

    // The mark taken off, the project is the client's own again.
    expect(await projectStatus(staff.page, projectId)).toBe(200);
    await row.getByRole("button", { name: "Bỏ đánh dấu khách hàng" }).click();
    await expect(row.getByText("Khách hàng", { exact: true })).toHaveCount(0, { timeout: 20_000 });
    expect(await projectStatus(staff.page, projectId)).toBe(404);
    expect(await projectStatus(clientPage, projectId)).toBe(200);
  } finally {
    // Whatever happened above, no later spec meets a project open to everyone.
    await withDb((db) =>
      db.collection("user").updateMany({ isClient: true }, { $unset: { isClient: "" } }),
    );
  }
});
