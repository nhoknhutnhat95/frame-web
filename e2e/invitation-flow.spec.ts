import { expect, test } from "@playwright/test";
import { createActor, createProject, workspaceSlugOf } from "./phase2-helpers";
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

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Invitation Flow");

  const invitee = makeAccount("invitee");

  // --- The admin invites an address --------------------------------------
  await admin.page.goto(`/w/${slug}/projects/${projectId}?tab=members`);
  await admin.page
    .getByRole("button", { name: /Invite/i })
    .first()
    .click();

  const dialog = admin.page.getByRole("dialog");
  await dialog.getByLabel(/Email/i).fill(invitee.email);
  await dialog
    .getByRole("button", { name: /Send invitation|Invite|Create/i })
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

  await expect(guest.getByRole("heading", { name: /You have been invited/ })).toBeVisible({
    timeout: 20_000,
  });
  // It has to name the address, or you cannot know which account to use.
  await expect(guest.getByText(invitee.email)).toBeVisible();

  // --- Signed in as somebody else, it says so -----------------------------
  await bystander.page.goto(inviteUrl);
  await expect(bystander.page.getByRole("heading", { name: /different account/ })).toBeVisible({
    timeout: 20_000,
  });
  await expect(bystander.page.getByRole("button", { name: /Accept invitation/ })).toHaveCount(0);

  // --- Creating an account through the link comes back to it --------------
  await guest.getByRole("link", { name: /Create an account/i }).click();
  await guest.waitForURL(/\/sign-up/, { timeout: 20_000 });

  // Filled in place rather than through the shared helper: that one navigates
  // to /sign-up itself, which would drop the ?next= carrying us back here.
  await guest.getByLabel("Name").fill(invitee.name);
  await guest.getByLabel("Email").fill(invitee.email);
  await guest.getByLabel("Password").fill(invitee.password);
  await guest.getByRole("button", { name: "Create account" }).click();

  await guest.waitForURL((url) => url.pathname.startsWith("/invitations/"), { timeout: 30_000 });
  await expect(guest.getByRole("heading", { name: /Join "Invitation Flow"/ })).toBeVisible({
    timeout: 20_000,
  });

  // --- Accepting lands inside the project ---------------------------------
  await guest.getByRole("button", { name: /Accept invitation/i }).click();
  await guest.waitForURL(/\/projects\//, { timeout: 30_000 });
  await expect(guest.getByText("Invitation Flow").first()).toBeVisible({ timeout: 20_000 });

  // --- The link is spent, and the admin sees the new member ---------------
  await guest.goto(inviteUrl);
  await expect(guest.getByRole("heading", { name: /already been used/ })).toBeVisible({
    timeout: 20_000,
  });

  await admin.page.reload();
  await expect(admin.page.getByText(invitee.name).first()).toBeVisible({ timeout: 20_000 });

  await guestContext.close();
  await Promise.all([admin.close(), bystander.close()]);
});
