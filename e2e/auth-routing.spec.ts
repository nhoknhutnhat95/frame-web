import { expect, test } from "@playwright/test";
import { createActor, withDb } from "./phase2-helpers";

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

  // A name nobody has is told so in the words a wrong password gets, so the
  // form cannot be used to find out which names exist.
  await page.getByLabel("Tên đăng nhập").fill("khong-co-ai");
  await page.getByLabel("Mật khẩu").fill(actor.account.password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  const refusal = page.getByText("Tên đăng nhập hoặc mật khẩu không khớp với tài khoản nào.");
  await expect(refusal).toBeVisible({ timeout: 20_000 });

  await page.getByLabel("Tên đăng nhập").fill(actor.account.username);
  await page.getByLabel("Mật khẩu").fill("khong-phai-mat-khau");
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(refusal).toBeVisible({ timeout: 20_000 });

  // Signing in returns to what they were trying to reach, not to the home page.
  // Typed with capitals, as a name often is.
  await page.getByLabel("Tên đăng nhập").fill(actor.account.username.toUpperCase());
  await page.getByLabel("Mật khẩu").fill(actor.account.password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();

  await page.waitForURL((url) => url.pathname === deepLink, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Việc của tôi" })).toBeVisible({
    timeout: 20_000,
  });

  await guest.close();
});

test("signing up asks for a login name, and says what one is", async ({ browser }) => {
  const guest = await browser.newContext();
  const page = await guest.newPage();
  await page.goto("/sign-up");

  // An address is what this field used to take.
  await page.getByLabel("Họ tên").fill("Người Mới");
  await page.getByLabel("Tên đăng nhập").fill("nguoi.moi@congty.com");
  await page.getByLabel("Mật khẩu").fill("Test1234!");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();

  await expect(page.getByText(/^Tên đăng nhập dài 2–30 ký tự/)).toBeVisible();
  await expect(page).toHaveURL(/\/sign-up/);

  await guest.close();
});

test("an account from before login names still signs in by its old address", async ({
  browser,
}) => {
  const actor = await createActor(browser, "legacy");
  await actor.close();

  // What such an account holds: the address its owner typed, where a newer
  // account has a placeholder nobody knows.
  const address = `legacy-${Date.now().toString(36)}@local.test`;
  await withDb((db) =>
    db
      .collection("user")
      .updateOne({ username: actor.account.username }, { $set: { email: address } }),
  );

  const guest = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await guest.newPage();
  await page.goto("/sign-in");

  // Their browser has it saved and will go on filling it in.
  await page.getByLabel("Tên đăng nhập").fill(address);
  await page.getByLabel("Mật khẩu").fill(actor.account.password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await page.waitForURL(/\/projects/, { timeout: 30_000 });

  // Inside, the account is called by its login name and nothing else.
  await page.getByRole("button", { name: `Menu tài khoản của ${actor.account.name}` }).click();
  await expect(page.getByRole("menu").getByText(actor.account.username)).toBeVisible();
  await expect(page.getByText(address)).toHaveCount(0);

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
