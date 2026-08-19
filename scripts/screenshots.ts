import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";

/**
 * Captures the reference screenshots listed in the spec into docs/screenshots.
 *
 * Run against a server that is already up:
 *   pnpm dev                       (in one terminal)
 *   pnpm exec tsx scripts/screenshots.ts
 */

const BASE_URL = process.env.SCREENSHOT_BASE_URL ?? "http://127.0.0.1:3000";
const OUT_DIR = "docs/screenshots";
const FIXTURE = path.resolve("src/test/fixtures/sample-5s.mp4");

const account = {
  name: "Alex Nguyen",
  email: `shots-${Date.now().toString(36)}@local.test`,
  password: "Shots1234!",
};

async function signUp(page: Page) {
  await page.goto(`${BASE_URL}/sign-up`);
  await page.getByLabel("Name").fill(account.name);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/w\//, { timeout: 60_000 });
}

async function createProject(page: Page, name: string) {
  await page.getByRole("button", { name: "New Project" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await page.waitForTimeout(1500);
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
  await createProject(page, "Summer Campaign");
  await createProject(page, "Product Launch");
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT_DIR}/dashboard-1440x900.png` });

  await page.getByRole("link", { name: "Summer Campaign" }).first().click();
  await page.waitForURL(/\/projects\//, { timeout: 30_000 });

  await page.locator('[data-testid="upload-input"]').setInputFiles(FIXTURE);
  await page.waitForSelector('a[href*="/assets/"]', { timeout: 90_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT_DIR}/project-1440x900.png` });

  await page.locator('a[href*="/assets/"]').first().click();
  await page.waitForURL(/\/assets\//, { timeout: 30_000 });
  await page.waitForTimeout(2500);

  // A comment so the panel is not empty in the captured frame.
  await page.getByLabel("Comment", { exact: true }).click();
  await page
    .getByLabel("Comment", { exact: true })
    .fill("Logo appears too late — pull it in a beat.");
  await page.getByRole("button", { name: "Send comment" }).click();
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${OUT_DIR}/review-1440x900.png` });

  // Drawing mode, with the floating toolbar visible.
  await page.getByLabel("Draw on the video").click();
  await page.getByLabel("Draw Rectangle").click();
  const stage = (await page.locator('[data-testid="video-stage"]').boundingBox())!;
  await page.mouse.move(stage.x + stage.width * 0.32, stage.y + stage.height * 0.35);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width * 0.62, stage.y + stage.height * 0.68, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT_DIR}/review-drawing-1440x900.png` });

  // Fields tab.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  const confirmDismissed = page.getByRole("tab", { name: "Fields" });
  await confirmDismissed.click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT_DIR}/review-fields-1440x900.png` });

  // Mobile review layout.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT_DIR}/review-mobile-390x844.png` });

  await context.close();
  await browser.close();
  console.log(`Screenshots written to ${OUT_DIR}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
