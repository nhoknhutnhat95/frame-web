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
  await dialog.getByLabel(/Email/i).fill("roster-guest@example.com");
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
