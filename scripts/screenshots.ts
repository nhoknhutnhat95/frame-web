import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { MongoClient, ObjectId } from "mongodb";

/**
 * Captures the reference screenshots listed in the spec into docs/screenshots.
 *
 * Run against a server that is already up:
 *   pnpm dev                       (in one terminal)
 *   pnpm exec tsx scripts/screenshots.ts
 *
 * Phase 2 states need more than one person — nobody may approve their own
 * upload — so the script signs up a reviewer and a client too, and grants their
 * project roles directly in the database. That is the same shortcut the E2E
 * helpers take: the invitation flow has its own test, and repeating it here
 * would only make the screenshots slower to produce.
 */

const BASE_URL = process.env.SCREENSHOT_BASE_URL ?? "http://127.0.0.1:3000";
const MONGO_URI = process.env.MONGODB_URI ?? "mongodb://localhost:27017";
const MONGO_DB = process.env.MONGODB_DB ?? "frame_review";
const OUT_DIR = "docs/screenshots";
const FIXTURE = path.resolve("src/test/fixtures/sample-5s.mp4");

const stamp = Date.now().toString(36);

interface Account {
  name: string;
  email: string;
  password: string;
}

function account(role: string, name: string): Account {
  return { name, email: `shots-${role}-${stamp}@local.test`, password: "Shots1234!" };
}

const OWNER = account("owner", "Alex Nguyen");
const REVIEWER = account("reviewer", "Priya Shah");
const CLIENT = account("client", "Jordan Reed");

async function withDb<T>(run: (db: import("mongodb").Db) => Promise<T>): Promise<T> {
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  try {
    return await run(client.db(MONGO_DB));
  } finally {
    await client.close();
  }
}

async function signUp(page: Page, who: Account) {
  await page.goto(`${BASE_URL}/sign-up`);
  await page.getByLabel("Name").fill(who.name);
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(who.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/w\//, { timeout: 60_000 });
}

/** A signed-up account in its own browser context. */
async function actor(browser: Browser, who: Account) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await signUp(page, who);

  const userId = await withDb(async (db) => {
    const user = await db.collection("user").findOne({ email: who.email });
    if (!user) throw new Error(`No account for ${who.email}`);
    return String(user._id);
  });

  return { page, userId, close: () => context.close() };
}

async function grantRoles(projectId: string, userId: string, roles: string[]) {
  await withDb(async (db) => {
    const project = await db
      .collection("projects")
      .findOne({ _id: ObjectId.createFromHexString(projectId) });
    if (!project) throw new Error("Project not found");

    const now = new Date();
    await db.collection("workspace_members").updateOne(
      { workspaceId: project.workspaceId, userId },
      {
        $set: { role: "workspace_member", updatedAt: now },
        $setOnInsert: {
          _id: new ObjectId(),
          workspaceId: project.workspaceId,
          userId,
          createdAt: now,
        },
      },
      { upsert: true },
    );

    await db.collection("project_members").updateOne(
      { projectId: project._id, userId },
      {
        $set: { roles, status: "active", updatedAt: now },
        $setOnInsert: {
          _id: new ObjectId(),
          workspaceId: project.workspaceId,
          projectId: project._id,
          userId,
          invitedBy: "screenshots",
          createdAt: now,
        },
      },
      { upsert: true },
    );
  });
}

async function createProject(page: Page, name: string): Promise<string> {
  await page.getByRole("button", { name: "New Project" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await page.waitForTimeout(1500);

  await page.getByRole("link", { name, exact: false }).first().click();
  await page.waitForURL(/\/projects\//, { timeout: 30_000 });
  return page.url().split("/projects/")[1].split(/[?#]/)[0];
}

/** Uploads the fixture and waits until the card is playable. */
async function uploadVideo(page: Page): Promise<string> {
  await page.locator('[data-testid="upload-input"]').setInputFiles(FIXTURE);
  await page.waitForSelector('[data-testid="video-card"][data-processing="ready"]', {
    timeout: 180_000,
  });
  const href = await page.locator('a[href*="/videos/"]').first().getAttribute("href");
  return href!.split("/videos/")[1].split(/[?#]/)[0];
}

async function shot(page: Page, name: string, waitMs = 1200) {
  await page.waitForTimeout(waitMs);
  await page.screenshot({ path: `${OUT_DIR}/${name}.png` });
  console.log(`  ${name}.png`);
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const browser = await chromium.launch();

  /* --- Signed out ------------------------------------------------------- */

  const anon = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const anonPage = await anon.newPage();
  await anonPage.goto(`${BASE_URL}/sign-in`);
  await anonPage.waitForLoadState("networkidle");
  await shot(anonPage, "sign-in-1440x900", 400);
  await anon.close();

  /* --- Cast ------------------------------------------------------------- */

  const owner = await actor(browser, OWNER);
  const reviewer = await actor(browser, REVIEWER);
  const client = await actor(browser, CLIENT);

  const slug = new URL(owner.page.url()).pathname.split("/")[2];
  const page = owner.page;

  await page.goto(`${BASE_URL}/w/${slug}`);
  const projectId = await createProject(page, "Summer Campaign");
  await page.goto(`${BASE_URL}/w/${slug}`);
  await createProject(page, "Product Launch");

  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  /* --- Tags, so the project screen is not bare --------------------------- */

  await page.goto(`${BASE_URL}/w/${slug}/projects/${projectId}?tab=settings`);
  const tagInput = page.getByLabel("New tag");
  await tagInput.waitFor({ state: "visible" });
  for (const tag of ["Hero", "Cutdown"]) {
    // Click first: filling before hydration leaves the controlled input empty,
    // which keeps the Add button disabled.
    await tagInput.click();
    await tagInput.fill(tag);
    await page.getByRole("button", { name: "Add", exact: true }).click({ timeout: 30_000 });
    await page.waitForTimeout(1000);
  }
  await shot(page, "project-settings-1440x900");

  /* --- Upload and review ------------------------------------------------- */

  await page.goto(`${BASE_URL}/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(page);
  await withDb(async (db) => {
    await db.collection("videos").updateOne(
      { _id: ObjectId.createFromHexString(videoId) },
      {
        $set: {
          internalReviewerIds: [reviewer.userId],
          clientReviewerIds: [client.userId],
        },
      },
    );
  });

  await page.reload();

  // Tag it through the dialog, which is also worth a capture.
  await page
    .locator('[data-testid="video-card"]')
    .first()
    .getByRole("button", { name: /^Actions for/ })
    .click();
  await page.getByRole("menuitem", { name: "Edit details" }).click();
  const detailsDialog = page.getByRole("dialog");
  await detailsDialog.getByRole("button", { name: "Hero", exact: true }).click();
  await shot(page, "video-details-dialog-1440x900", 600);
  await detailsDialog.getByRole("button", { name: "Save changes" }).click();
  await page.waitForTimeout(1500);

  await shot(page, "project-1440x900");

  const reviewUrl = `${BASE_URL}/w/${slug}/projects/${projectId}/videos/${videoId}`;
  await page.goto(reviewUrl);
  await page.waitForTimeout(2500);

  await page.getByLabel("Comment", { exact: true }).click();
  await page
    .getByLabel("Comment", { exact: true })
    .fill("Logo appears too late — pull it in a beat.");
  await page.getByRole("button", { name: "Send comment" }).click();
  await shot(page, "review-1440x900", 2000);

  // Drawing mode, with the floating toolbar visible.
  await page.getByLabel("Draw on the video").click();
  await page.getByLabel("Draw Rectangle").click();
  const stage = (await page.locator('[data-testid="video-stage"]').boundingBox())!;
  await page.mouse.move(stage.x + stage.width * 0.32, stage.y + stage.height * 0.35);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width * 0.62, stage.y + stage.height * 0.68, { steps: 12 });
  await page.mouse.up();
  await shot(page, "review-drawing-1440x900", 600);

  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  await page.getByRole("tab", { name: "Fields" }).click();
  await shot(page, "review-fields-1440x900", 800);

  /* --- Workflow ---------------------------------------------------------- */

  await page.goto(reviewUrl);
  await page.getByRole("button", { name: "Submit for internal review" }).click();
  const submitDialog = page.getByRole("dialog");
  await shot(page, "workflow-submit-dialog-1440x900", 600);
  await submitDialog.getByRole("button", { name: "Submit" }).click();
  await page.waitForTimeout(2000);

  // The reviewer has work waiting, so their dashboard is the one worth showing.
  await reviewer.page.goto(`${BASE_URL}/w/${slug}/dashboard`);
  await shot(reviewer.page, "dashboard-reviewer-1440x900", 2500);

  // And they see the decision actions the uploader does not.
  await reviewer.page.goto(reviewUrl);
  await shot(reviewer.page, "workflow-internal-review-1440x900", 2500);

  await reviewer.page.getByRole("button", { name: "Approve internal" }).click();
  await reviewer.page.getByRole("dialog").getByRole("button", { name: "Approve and send" }).click();
  await reviewer.page.waitForTimeout(2000);

  // The client sees the deadline and the automatic-approval warning.
  await client.page.goto(reviewUrl);
  await shot(client.page, "workflow-client-review-1440x900", 2500);

  // Version history.
  await page.goto(reviewUrl);
  await page.waitForTimeout(2000);
  await page.getByRole("button", { name: /^v\d/ }).first().click();
  await shot(page, "review-versions-1440x900", 600);

  // The grid again, now that the video has a stage worth showing: a draft-only
  // capture says nothing about how the status panel reads in flight.
  await page.goto(`${BASE_URL}/w/${slug}/projects/${projectId}`);
  await shot(page, "project-statuses-1440x900", 2000);

  /* --- Project tabs and dashboard ---------------------------------------- */

  await page.goto(`${BASE_URL}/w/${slug}/projects/${projectId}?tab=queue`);
  await shot(page, "project-queue-1440x900", 1500);

  await page.goto(`${BASE_URL}/w/${slug}/projects/${projectId}?tab=activity`);
  await shot(page, "project-activity-1440x900", 1500);

  await page.goto(`${BASE_URL}/w/${slug}/projects/${projectId}?tab=members`);
  await shot(page, "project-members-1440x900", 1500);

  await page.goto(`${BASE_URL}/w/${slug}/dashboard`);
  await shot(page, "dashboard-1440x900", 2000);

  await reviewer.page.goto(`${BASE_URL}/w/${slug}/dashboard`);
  await reviewer.page.getByRole("button", { name: /Notifications/ }).click();
  await shot(reviewer.page, "notifications-1440x900", 1200);

  /* --- Mobile ------------------------------------------------------------ */

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(reviewUrl);
  await shot(page, "review-mobile-390x844", 2500);

  await Promise.all([owner.close(), reviewer.close(), client.close()]);
  await browser.close();
  console.log(`\nScreenshots written to ${OUT_DIR}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
