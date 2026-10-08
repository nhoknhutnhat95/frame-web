import { expect, test } from "@playwright/test";
import { createActor } from "./phase2-helpers";

/**
 * Where the app sends you when a page will not load.
 *
 * Every one of these used to render "Something went wrong", with a suggestion
 * to check that the application can reach MongoDB. None of them has anything to
 * do with MongoDB: you are signed out, or the id in the URL is not a real one.
 */

test.describe.configure({ mode: "serial" });

test("a signed-out deep link goes to sign-in and comes back", async ({ browser }) => {
  const actor = await createActor(browser, "routing");
  const deepLink = `/dashboard`;
  await actor.close();

  const guest = await browser.newContext();
  const page = await guest.newPage();

  await page.goto(deepLink);
  await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=${encodeURIComponent(deepLink)}`));
  await expect(page.getByRole("heading", { name: "Đăng nhập" })).toBeVisible();

  // The field is called a login name, which invites a bare one. It is refused
  // under the field, in words that say what one looks like.
  await page.getByLabel("Tên đăng nhập").fill("tuan");
  await page.getByLabel("Mật khẩu").fill(actor.account.password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page.getByText("Tên đăng nhập phải có dạng ban@congty.com")).toBeVisible();

  // Signing in returns to what they were trying to reach, not to the home page.
  await page.getByLabel("Tên đăng nhập").fill(actor.account.email);
  await page.getByLabel("Mật khẩu").fill(actor.account.password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();

  await page.waitForURL((url) => url.pathname === deepLink, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Việc của tôi" })).toBeVisible({
    timeout: 20_000,
  });

  await guest.close();
});

test("a malformed id is a missing page, not a failure", async ({ browser }) => {
  const actor = await createActor(browser, "badid");

  // Ids that cannot be ids. The third used to be a workspace slug that did not
  // exist; with no workspace in the URL, the equivalent is a video id under a
  // project id where neither is real.
  for (const path of [
    "/videos/not-an-id",
    "/projects/not-an-id",
    "/projects/not-an-id/videos/not-an-id",
  ]) {
    await actor.page.goto(path);
    await expect(
      actor.page.getByRole("heading", { name: "Không tìm thấy trang" }),
      path,
    ).toBeVisible({
      timeout: 20_000,
    });
    // The error boundary's advice would send someone to check the database.
    await expect(actor.page.getByText("MongoDB"), path).toHaveCount(0);
  }

  await actor.close();
});

test("public pages stay reachable while signed out", async ({ browser }) => {
  const guest = await browser.newContext();
  const page = await guest.newPage();

  // A share link and an invitation are for people who are not signed in yet.
  for (const path of ["/invitations/not-a-real-token", "/review/not-a-real-token", "/sign-up"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(new RegExp(path.split("/")[1]));
  }

  await guest.close();
});
