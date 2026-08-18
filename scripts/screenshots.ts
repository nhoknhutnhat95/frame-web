import { chromium, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";

/**
 * Captures the reference screenshots listed in the spec into docs/screenshots.
 * Run against a server that is already up:  pnpm dev  then  tsx scripts/screenshots.ts
 */

const BASE_URL = process.env.SCREENSHOT_BASE_URL ?? "http://127.0.0.1:3000";
const OUT_DIR = "docs/screenshots";

const account = {
  name: "Screenshot User",
  email: `shots-${Date.now().toString(36)}@local.test`,
  password: "Shots1234!",
};

async function signUp(page: Page) {
  await page.goto(`${BASE_URL}/sign-up`);
  await page.getByLabel("Name").fill(account.name);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/w\//, { timeout: 30_000 });
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  await page.goto(`${BASE_URL}/sign-in`);
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${OUT_DIR}/sign-in-1440x900.png` });

  await signUp(page);
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${OUT_DIR}/dashboard-empty-1440x900.png` });

  // A project so the dashboard has a card to show.
  await page.getByRole("button", { name: "New Project" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Demo Project");
  await dialog.getByRole("button", { name: "Create project" }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT_DIR}/dashboard-1440x900.png` });

  await page.getByRole("link", { name: "Demo Project" }).first().click();
  await page.waitForURL(/\/projects\//, { timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${OUT_DIR}/project-1440x900.png` });

  await context.close();
  await browser.close();
  console.log(`Screenshots written to ${OUT_DIR}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
