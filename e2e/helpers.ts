import { expect, type Page } from "@playwright/test";

/** Shared helpers for the end-to-end journeys. */

export interface TestAccount {
  name: string;
  /** What the account signs in with. */
  username: string;
  password: string;
}

/**
 * A unique account per run keeps the suite independent of leftover data.
 *
 * The prefix is cut to fit: a login name is at most thirty characters, the
 * part that makes it unique takes up to twelve of them, and some specs build
 * their prefix out of other things.
 */
export function makeAccount(prefix: string): TestAccount {
  const unique = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const stem = prefix
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 16);
  return {
    name: `Test ${prefix}`,
    username: `${stem}-${unique}`,
    password: "Test1234!",
  };
}

export async function signUp(page: Page, account: TestAccount): Promise<void> {
  await page.goto("/sign-up");
  await page.getByLabel("Họ tên").fill(account.name);
  await page.getByLabel("Tên đăng nhập").fill(account.username);
  await page.getByLabel("Mật khẩu").fill(account.password);
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await page.waitForURL(/\/projects/, { timeout: 30_000 });
}

export async function signIn(page: Page, account: TestAccount): Promise<void> {
  await page.goto("/sign-in");
  await page.getByLabel("Tên đăng nhập").fill(account.username);
  await page.getByLabel("Mật khẩu").fill(account.password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await page.waitForURL(/\/projects/, { timeout: 30_000 });
}

export async function createProject(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Dự án mới" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tên").fill(name);
  await dialog.getByRole("button", { name: "Tạo dự án" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
}

export async function openProject(page: Page, name: string): Promise<void> {
  await page.getByRole("link", { name, exact: false }).first().click();
  await page.waitForURL(/\/projects\//, { timeout: 30_000 });
}
