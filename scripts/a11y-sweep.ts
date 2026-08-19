/**
 * Accessibility sweep over the app's screens.
 *
 * Looks for the failures a keyboard or screen-reader user hits first:
 * interactive elements with no accessible name, images with no alt, form
 * controls with no label, and headings that skip a level. It signs up, uploads
 * the fixture and walks the real screens, so it checks what actually renders
 * rather than what the source suggests.
 *
 * Run it against a production build - the dev overlay adds its own DOM:
 *
 *   pnpm exec next start --port 3210
 *   pnpm a11y
 *
 * Exits non-zero if any screen has a problem, so it can gate a release.
 */
import { chromium, type Page } from "@playwright/test";
import { Db, MongoClient, ObjectId } from "mongodb";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3210";
const DB = process.env.MONGODB_DB ?? "frame_review_a11y";
const stamp = Date.now().toString(36);

const CHECK = `() => {
  const problems = [];
  const name = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria;
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? '');
      if (parts.join(' ').trim()) return parts.join(' ');
    }
    if (el.id) {
      const label = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (label?.textContent?.trim()) return label.textContent;
    }
    if (el.closest('label')?.textContent?.trim()) return el.closest('label').textContent;
    const title = el.getAttribute('title');
    if (title && title.trim()) return title;
    const placeholder = el.getAttribute('placeholder');
    if (placeholder && placeholder.trim()) return placeholder;
    return (el.textContent ?? '').trim();
  };

  const describe = (el) =>
    el.tagName.toLowerCase() +
    (el.className && typeof el.className === 'string' ? '.' + el.className.split(/\\s+/).slice(0, 2).join('.') : '');

  for (const el of document.querySelectorAll('button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="combobox"]')) {
    if (el.getAttribute('aria-hidden') === 'true') continue;
    if (el.offsetParent === null && el.getClientRects().length === 0) continue;
    if (!name(el)) problems.push('unnamed control: ' + describe(el));
  }

  for (const el of document.querySelectorAll('input:not([type=hidden]), select, textarea')) {
    if (el.offsetParent === null && el.getClientRects().length === 0) continue;
    if (!name(el)) problems.push('unlabelled field: ' + describe(el));
  }

  for (const img of document.querySelectorAll('img')) {
    if (img.getAttribute('alt') === null) problems.push('img with no alt: ' + (img.getAttribute('src') ?? '').slice(0, 60));
  }

  let previous = 0;
  for (const h of document.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const level = Number(h.tagName[1]);
    if (previous && level > previous + 1) {
      problems.push('heading jumps h' + previous + ' -> h' + level + ': ' + (h.textContent ?? '').trim().slice(0, 40));
    }
    previous = level;
  }

  return problems;
}`;

async function withDb<T>(run: (db: Db) => Promise<T>): Promise<T> {
  const client = new MongoClient(process.env.MONGODB_URI ?? "mongodb://localhost:27017");
  await client.connect();
  try {
    return await run(client.db(DB));
  } finally {
    await client.close();
  }
}

async function signUp(page: Page, who: { name: string; email: string; password: string }) {
  await page.goto(`${BASE}/sign-up`);
  await page.getByLabel("Name").fill(who.name);
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(who.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/w\//, { timeout: 60_000 });
}

const results: Array<{ label: string; problems: string[] }> = [];
async function audit(page: Page, label: string) {
  await page.waitForTimeout(1200);
  const problems = (await page.evaluate(`(${CHECK})()`)) as string[];
  results.push({ label, problems });
  console.log(
    `${problems.length === 0 ? "  ok  " : " FAIL "} ${label}${problems.length ? " — " + problems.length : ""}`,
  );
  for (const p of problems) console.log(`         ${p}`);
}

async function main(): Promise<number> {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  await page.goto(`${BASE}/sign-in`);
  await audit(page, "sign-in");

  const owner = { name: "A11y Owner", email: `a11y-${stamp}@local.test`, password: "A11y1234!" };
  await signUp(page, owner);
  const slug = new URL(page.url()).pathname.split("/")[2];

  await audit(page, "projects");

  await page.getByRole("button", { name: "New Project" }).first().click();
  await page.getByRole("dialog").getByLabel("Name").fill("A11y Project");
  await audit(page, "new project dialog");
  await page.getByRole("dialog").getByRole("button", { name: "Create project" }).click();
  await page.waitForTimeout(1500);

  await page.getByRole("link", { name: "A11y Project" }).first().click();
  await page.waitForURL(/\/projects\//, { timeout: 30_000 });
  const projectId = page.url().split("/projects/")[1].split(/[?#]/)[0];

  await page
    .locator('[data-testid="upload-input"]')
    .setInputFiles("src/test/fixtures/sample-5s.mp4");
  await page.waitForSelector('[data-testid="video-card"][data-processing="ready"]', {
    timeout: 180_000,
  });
  await audit(page, "project · videos");

  for (const tab of ["queue", "activity", "members", "settings"]) {
    await page.goto(`${BASE}/w/${slug}/projects/${projectId}?tab=${tab}`);
    await audit(page, `project · ${tab}`);
  }

  await page.goto(`${BASE}/w/${slug}/projects/${projectId}`);
  await page
    .locator('[data-testid="video-card"]')
    .first()
    .getByRole("button", { name: /^Actions for/ })
    .click();
  await page.getByRole("menuitem", { name: "Edit details" }).click();
  await audit(page, "video details dialog");
  await page.keyboard.press("Escape");

  const videoId = await withDb(async (db) => {
    const video = await db
      .collection("videos")
      .findOne({ projectId: ObjectId.createFromHexString(projectId) });
    return String(video!._id);
  });

  await page.goto(`${BASE}/w/${slug}/projects/${projectId}/videos/${videoId}`);
  await audit(page, "review screen");

  await page.getByRole("button", { name: "Submit for internal review" }).click();
  await audit(page, "submit dialog");
  await page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
  await page.waitForTimeout(2000);
  await audit(page, "review screen · internal review");

  await page.goto(`${BASE}/w/${slug}/dashboard`);
  await audit(page, "dashboard");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/w/${slug}/projects/${projectId}/videos/${videoId}`);
  await audit(page, "review screen · mobile 390px");

  await context.close();
  await browser.close();

  const failed = results.filter((r) => r.problems.length > 0);
  console.log(`\n${results.length - failed.length}/${results.length} screens clean`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main()
  .then((failures) => process.exit(failures === 0 ? 0 : 1))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
