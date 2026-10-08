import { expect, test, type Page } from "@playwright/test";
import { createActor, createProject, grantRoles } from "./phase2-helpers";

/**
 * Who is on the project, and what am I here.
 *
 * The roster used to sit behind the capability that changes it, so anybody who
 * was not an administrator could not see who else was on the project at all —
 * a reviewer wondering who to raise something with was told the tab did not
 * exist. Seeing and changing are separate questions now, and this asks both of
 * them from both sides.
 *
 * The role badge answers the other half: what a person may do here, said in
 * the header rather than left to be inferred from which buttons are missing.
 */

test.describe.configure({ mode: "serial" });

/** The roster tab, opened by its own link so the URL is exercised too. */
async function openMembers(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=members`);
  await expect(page.getByRole("heading", { name: "Thành viên" })).toBeVisible({ timeout: 20_000 });
}

test("a reviewer sees the roster and none of the controls that change it", async ({ browser }) => {
  const admin = await createActor(browser, "rosteradmin");
  const reviewer = await createActor(browser, "rosterreviewer");
  const projectId = await createProject(admin.page, "Roster");
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  // The admin invites somebody, so there is a pending invitation to hide.
  await admin.page.goto(`/projects/${projectId}?tab=members`);
  await admin.page.getByRole("button", { name: /Mời/i }).first().click();
  const dialog = admin.page.getByRole("dialog");
  await dialog.getByLabel("Tên đăng nhập").fill("roster-guest@example.com");
  await dialog
    .getByRole("button", { name: /Tạo lời mời|Mời|Tạo/i })
    .first()
    .click();
  await expect(dialog.locator("input[readonly]").first()).toBeVisible({ timeout: 20_000 });
  await admin.page.keyboard.press("Escape");

  await openMembers(reviewer.page, projectId);

  // Both people, by name, with their roles beside them.
  await expect(reviewer.page.getByText(admin.account.name)).toBeVisible();
  await expect(reviewer.page.getByText(reviewer.account.name)).toBeVisible();
  await expect(reviewer.page.getByText("Người duyệt nội bộ").first()).toBeVisible();

  // Absent rather than present and refused.
  await expect(reviewer.page.getByRole("button", { name: /^Mời/ })).toHaveCount(0);
  await expect(
    reviewer.page.getByRole("button", { name: `Thao tác với ${admin.account.name}` }),
  ).toHaveCount(0);

  // The invitation queue is the administrator's pipeline, not the roster.
  await expect(reviewer.page.getByText("Lời mời đang chờ")).toHaveCount(0);
  await expect(reviewer.page.getByText("roster-guest@example.com")).toHaveCount(0);

  // And the settings tab, which is administration, is still not offered.
  const tabs = await reviewer.page.getByRole("tab").allInnerTexts();
  expect(tabs.map((tab) => tab.split("\n")[0])).toContain("Thành viên");
  expect(tabs.map((tab) => tab.split("\n")[0])).not.toContain("Thiết lập");
});

test("the admin still runs the roster", async ({ browser }) => {
  const admin = await createActor(browser, "rostermanage");
  const member = await createActor(browser, "rostermember");
  const projectId = await createProject(admin.page, "Roster Admin");
  await grantRoles(projectId, member.userId, ["viewer"]);

  await openMembers(admin.page, projectId);
  await expect(admin.page.getByRole("button", { name: /^Mời/ })).toBeVisible();

  // The control the reviewer above does not get, doing what it says.
  await admin.page.getByRole("button", { name: `Thao tác với ${member.account.name}` }).click();
  await admin.page.getByRole("menuitem", { name: "Đổi vai trò" }).click();
  const dialog = admin.page.getByRole("dialog");
  await dialog.getByText("Người sản xuất").click();
  await dialog.getByRole("button", { name: "Lưu vai trò" }).click();
  await expect(admin.page.getByText("Đã cập nhật vai trò")).toBeVisible({ timeout: 15_000 });

  // The change reaches the person it was made about.
  await member.page.goto(`/projects/${projectId}`);
  await expect(member.page.getByTestId("viewer-role")).toContainText("Người sản xuất", {
    timeout: 20_000,
  });
});

test("the header says what the viewer is in this project", async ({ browser }) => {
  const admin = await createActor(browser, "rolebadgeadmin");
  const both = await createActor(browser, "rolebadgeboth");
  const client = await createActor(browser, "rolebadgeclient");
  const projectId = await createProject(admin.page, "Role Badge");
  await grantRoles(projectId, both.userId, ["content_creator", "internal_reviewer"]);
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await admin.page.goto(`/projects/${projectId}`);
  await expect(admin.page.getByTestId("viewer-role")).toHaveText(/Quản trị dự án/);

  // Several roles at once is the normal case for a small team, so all of them
  // are named rather than the first one found.
  await both.page.goto(`/projects/${projectId}`);
  const badge = both.page.getByTestId("viewer-role");
  await expect(badge).toContainText("Người sản xuất");
  await expect(badge).toContainText("Người duyệt nội bộ");

  // A client sees their own standing, and the roster, and nothing to change.
  // What they are still kept from is internal versions, comments and activity,
  // which `rbac-privacy-flow` asserts in full.
  await client.page.goto(`/projects/${projectId}`);
  await expect(client.page.getByTestId("viewer-role")).toContainText("Khách duyệt");
  await openMembers(client.page, projectId);
  await expect(client.page.getByText(admin.account.name)).toBeVisible();
  await expect(client.page.getByRole("button", { name: /^Mời/ })).toHaveCount(0);
});

test("the roster marks the row that is the reader's own", async ({ browser }) => {
  const admin = await createActor(browser, "selfrowadmin");
  const member = await createActor(browser, "selfrowmember");
  const projectId = await createProject(admin.page, "Self Row");
  await grantRoles(projectId, member.userId, ["internal_reviewer"]);

  // Two people, one marked row, and it is a different row for each of them.
  for (const actor of [admin, member]) {
    await openMembers(actor.page, projectId);
    const own = actor.page.locator('[data-self="true"]');
    await expect(own).toHaveCount(1);
    await expect(own).toContainText(actor.account.name);
    await expect(own.getByText("Bạn")).toBeVisible();
  }
});

test("the invite dialog opens empty every time", async ({ browser }) => {
  const admin = await createActor(browser, "invitereset");
  const projectId = await createProject(admin.page, "Invite Reset");
  await openMembers(admin.page, projectId);

  // One invitation, taken all the way to the link, on a role that is not the
  // default so that carrying it over would show.
  await admin.page.getByRole("button", { name: /^Mời/ }).click();
  const dialog = admin.page.getByRole("dialog");
  await dialog.getByLabel("Tên đăng nhập").fill("first@example.com");
  await dialog.getByText("Quản trị dự án").click();
  await dialog.getByRole("button", { name: /Tạo lời mời/ }).click();
  await expect(dialog.locator("input[readonly]")).toBeVisible({ timeout: 20_000 });

  // Out through the footer, which is the way somebody actually leaves: it set
  // the parent's state directly and never reached the dialog's own handler,
  // so nothing was forgotten.
  await dialog.getByRole("button", { name: "Xong" }).click();
  await expect(admin.page.getByRole("dialog")).toHaveCount(0);

  await admin.page.getByRole("button", { name: /^Mời/ }).click();
  const second = admin.page.getByRole("dialog");
  await expect(second.locator("input[readonly]")).toHaveCount(0);
  await expect(second.getByLabel("Tên đăng nhập")).toHaveValue("");

  // And on the role it starts on rather than the one last handed out.
  await expect(second.getByRole("checkbox").first()).not.toBeChecked();
  await expect(second.getByRole("checkbox").last()).toBeChecked();
});

test("an abandoned role edit is not carried to the next person", async ({ browser }) => {
  const admin = await createActor(browser, "roleseditadmin");
  const one = await createActor(browser, "roleseditone");
  const two = await createActor(browser, "roleseditwo");
  const projectId = await createProject(admin.page, "Roles Edit");
  await grantRoles(projectId, one.userId, ["viewer"]);
  await grantRoles(projectId, two.userId, ["internal_reviewer"]);
  await openMembers(admin.page, projectId);

  // Start changing one person's roles, then back out without saving.
  await admin.page.getByRole("button", { name: `Thao tác với ${one.account.name}` }).click();
  await admin.page.getByRole("menuitem", { name: "Đổi vai trò" }).click();
  const first = admin.page.getByRole("dialog");
  await expect(first).toContainText(one.account.name);
  await first.getByText("Quản trị dự án").click();
  await expect(first.getByRole("checkbox").first()).toBeChecked();
  await first.getByRole("button", { name: "Huỷ" }).click();
  await expect(admin.page.getByRole("dialog")).toHaveCount(0);

  // The next person's dialog shows their own roles, not the abandoned edit.
  await admin.page.getByRole("button", { name: `Thao tác với ${two.account.name}` }).click();
  await admin.page.getByRole("menuitem", { name: "Đổi vai trò" }).click();
  const second = admin.page.getByRole("dialog");
  await expect(second).toContainText(two.account.name);
  await expect(second.getByRole("checkbox").first()).not.toBeChecked();
  await expect(second.getByRole("checkbox").nth(2)).toBeChecked();
});
