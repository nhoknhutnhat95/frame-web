import { expect, test } from "@playwright/test";
import { createActor, createProject } from "./phase2-helpers";
import { makeAccount } from "./helpers";

/**
 * Joining a project by invitation.
 *
 * This flow had an API and a screen that produced links, and no page at the end
 * of them: the invitee landed on a 404. The states below are the ones a person
 * actually hits — arriving signed out, arriving as the wrong account, and
 * clicking a link somebody already used.
 */

test.describe.configure({ mode: "serial" });

test("an invited person signs up through the link and joins the project", async ({ browser }) => {
  const admin = await createActor(browser, "invadmin");
  const bystander = await createActor(browser, "invbystander");
  const projectId = await createProject(admin.page, "Invitation Flow");

  const invitee = makeAccount("invitee");

  // --- The admin invites an address --------------------------------------
  await admin.page.goto(`/projects/${projectId}?tab=members`);
  await admin.page.getByRole("button", { name: /Mời/i }).first().click();

  const dialog = admin.page.getByRole("dialog");

  // An address is what an invitation used to be made out to, and no account
  // can have one for a login name, so nobody could accept. The refusal says
  // what a login name is, and no link is made for it.
  await dialog.getByLabel("Tên đăng nhập").fill("khach@congty.com");
  await dialog.getByRole("button", { name: "Tạo lời mời" }).click();
  await expect(admin.page.getByText(/^Tên đăng nhập dài 2–30 ký tự/)).toBeVisible({
    timeout: 20_000,
  });
  await expect(dialog.locator("input[readonly]")).toHaveCount(0);

  await dialog.getByLabel("Tên đăng nhập").fill(invitee.username);
  await dialog
    .getByRole("button", { name: /Tạo lời mời|Mời|Tạo/i })
    .first()
    .click();

  const linkField = dialog.locator("input[readonly]").first();
  await expect(linkField).toBeVisible({ timeout: 20_000 });
  const inviteUrl = await linkField.inputValue();
  expect(inviteUrl).toContain("/invitations/");

  // --- Signed out, the link explains itself rather than 404ing ------------
  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  await guest.goto(inviteUrl);

  await expect(guest.getByRole("heading", { name: /Bạn được mời/ })).toBeVisible({
    timeout: 20_000,
  });
  // It has to give the login name, or you cannot know which account to use.
  await expect(guest.getByText(invitee.username)).toBeVisible();

  // --- Signed in as somebody else, it says so -----------------------------
  await bystander.page.goto(inviteUrl);
  await expect(bystander.page.getByRole("heading", { name: /tài khoản khác/ })).toBeVisible({
    timeout: 20_000,
  });
  await expect(bystander.page.getByRole("button", { name: /Chấp nhận lời mời/ })).toHaveCount(0);

  // --- Creating an account through the link comes back to it --------------
  await guest.getByRole("link", { name: /Tạo tài khoản/i }).click();
  await guest.waitForURL(/\/sign-up/, { timeout: 20_000 });

  // Filled in place rather than through the shared helper: that one navigates
  // to /sign-up itself, which would drop the ?next= carrying us back here.
  await guest.getByLabel("Họ tên").fill(invitee.name);
  await guest.getByLabel("Tên đăng nhập").fill(invitee.username);
  await guest.getByLabel("Mật khẩu").fill(invitee.password);
  await guest.getByRole("button", { name: "Tạo tài khoản" }).click();

  await guest.waitForURL((url) => url.pathname.startsWith("/invitations/"), { timeout: 30_000 });
  await expect(guest.getByRole("heading", { name: /Tham gia "Invitation Flow"/ })).toBeVisible({
    timeout: 20_000,
  });

  // --- Accepting lands inside the project ---------------------------------
  await guest.getByRole("button", { name: /Chấp nhận lời mời/i }).click();
  await guest.waitForURL(/\/projects\//, { timeout: 30_000 });
  await expect(guest.getByText("Invitation Flow").first()).toBeVisible({ timeout: 20_000 });

  // --- The link is spent, and the admin sees the new member ---------------
  await guest.goto(inviteUrl);
  await expect(guest.getByRole("heading", { name: /đã được dùng rồi/ })).toBeVisible({
    timeout: 20_000,
  });

  await admin.page.reload();
  await expect(admin.page.getByText(invitee.name).first()).toBeVisible({ timeout: 20_000 });

  await guestContext.close();
  await Promise.all([admin.close(), bystander.close()]);
});

test("an invitation reaches an existing account without the link", async ({ browser }) => {
  const admin = await createActor(browser, "banneradmin");
  const invitee = await createActor(browser, "bannerinvitee");
  const projectId = await createProject(admin.page, "Banner Flow");

  /** Invites a login name to the given project and waits for the link to appear. */
  async function invite(project: string, username: string) {
    await admin.page.goto(`/projects/${project}?tab=members`);
    await admin.page.getByRole("button", { name: /Mời/i }).first().click();

    const dialog = admin.page.getByRole("dialog");
    await dialog.getByLabel("Tên đăng nhập").fill(username);
    await dialog
      .getByRole("button", { name: /Tạo lời mời|Mời|Tạo/i })
      .first()
      .click();
    await expect(dialog.locator("input[readonly]").first()).toBeVisible({ timeout: 20_000 });
    await admin.page.keyboard.press("Escape");
  }

  // --- Invited into a project they do not belong to yet --------------------
  await invite(projectId, invitee.account.username);

  // The banner is what makes this reachable at all: every other route into a
  // project needs membership, and this invitation is the thing that grants it.
  await invitee.page.goto(`/projects`);
  const banner = invitee.page.getByTestId("pending-invitations");
  await expect(banner).toBeVisible({ timeout: 20_000 });
  await expect(banner.getByText("Banner Flow")).toBeVisible();

  // --- Accepting from the banner lands inside the project ------------------
  await banner.getByRole("button", { name: "Tham gia" }).first().click();
  await invitee.page.waitForURL(/\/projects\//, { timeout: 30_000 });
  await expect(invitee.page.getByText("Banner Flow").first()).toBeVisible({ timeout: 20_000 });

  // --- The banner is gone, and nobody else ever saw it ---------------------
  await invitee.page.goto(`/projects`);
  await expect(invitee.page.getByTestId("pending-invitations")).toHaveCount(0, {
    timeout: 20_000,
  });

  await admin.page.goto(`/projects`);
  await expect(admin.page.getByTestId("pending-invitations")).toHaveCount(0);

  // --- Invited again, now that they are in the workspace -------------------
  // This is the case the bell can carry, so it should.
  const second = await createProject(admin.page, "Second Project");
  await invite(second, invitee.account.username);

  await invitee.page.goto(`/projects`);
  await expect(invitee.page.getByRole("button", { name: /Thông báo, \d+ chưa đọc/ })).toBeVisible({
    timeout: 20_000,
  });
  await expect(invitee.page.getByTestId("pending-invitations")).toBeVisible({ timeout: 20_000 });

  await Promise.all([admin.close(), invitee.close()]);
});
