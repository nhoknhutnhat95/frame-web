import { expect, type Page } from "@playwright/test";

/** Shared helpers for the end-to-end journeys. */

export interface TestAccount {
  name: string;
  email: string;
  password: string;
}

/** A unique account per run keeps the suite independent of leftover data. */
export function makeAccount(prefix: string): TestAccount {
  const unique = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  return {
    name: `Test ${prefix}`,
    email: `${prefix}-${unique}@local.test`,
    password: "Test1234!",
  };
}

export async function signUp(page: Page, account: TestAccount): Promise<void> {
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill(account.name);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/projects/, { timeout: 30_000 });
}

export async function signIn(page: Page, account: TestAccount): Promise<void> {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/projects/, { timeout: 30_000 });
}

export async function createProject(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "New Project" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
}

export async function openProject(page: Page, name: string): Promise<void> {
  await page.getByRole("link", { name, exact: false }).first().click();
  await page.waitForURL(/\/projects\//, { timeout: 30_000 });
}
