import { mkdir } from "node:fs/promises";
import path from "node:path";
import { ObjectId } from "mongodb";
import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE,
  reviewUrl,
  uploadMedia,
  waitForUploadsToSettle,
  withDb,
} from "./phase2-helpers";

/**
 * Every screen, at a phone, a tablet and a desktop width.
 *
 * Three things are measured on each, none of which a screenshot comparison
 * would say in words: whether the page scrolls sideways, which elements end
 * outside the viewport without a scrollable ancestor to excuse them, and
 * which pieces of text are cut off by an `overflow: hidden` that was not
 * asked for with an ellipsis. Every assertion is soft, so one run reports the
 * whole app rather than the first screen that fails.
 *
 * With RESPONSIVE_SHOTS set to a directory, a full-page screenshot of each
 * screen at each width lands there — for eyes, since a layout can fit the
 * numbers and still be wrong.
 */

const VIEWPORTS = [
  { name: "phone", width: 375, height: 812 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1280, height: 800 },
] as const;

const SHOT_DIR = process.env.RESPONSIVE_SHOTS;

interface LayoutReport {
  pageOverflow: number;
  offenders: string[];
  /** Vertical scrollers that a too-wide child has made scroll sideways too. */
  sideways: string[];
  clipped: string[];
}

function measure(page: Page): Promise<LayoutReport> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;

    const describe = (el: Element) => {
      const testId = el.getAttribute("data-testid");
      const cls = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 4);
      const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      const tag = el.tagName.toLowerCase();
      return `${tag}${testId ? `[${testId}]` : ""}${cls.length ? `.${cls.join(".")}` : ""} "${text}"`;
    };

    // A declared horizontal scroller — a tab strip, a table wrapper — may hold
    // things wider than the viewport; that is what it is for. A vertical one
    // may not: CSS turns `overflow-y: auto` into `overflow-x: auto` as well, so
    // one row that is too wide lets the whole page wiggle sideways, and the
    // computed style alone cannot tell the two apart. Every layout here is
    // Tailwind, so the class list is the declared intent.
    const declaresSideways = (el: Element) =>
      (el.getAttribute("class") ?? "")
        .split(/\s+/)
        .some((token) => /^overflow-(x-)?(auto|scroll)$/.test(token));
    const insideSidewaysScroller = (el: Element) => {
      for (let node = el.parentElement; node; node = node.parentElement) {
        if (declaresSideways(node)) return true;
      }
      return false;
    };

    const outside = new Set<Element>();
    const parked = new Set<Element>();
    const offenders: string[] = [];
    const sideways: string[] = [];
    const clipped: string[] = [];

    for (const el of Array.from(document.querySelectorAll("body *"))) {
      // Document order puts a parent before its children, so one parked
      // ancestor is enough to excuse everything under it.
      if (el.parentElement && parked.has(el.parentElement)) {
        parked.add(el);
        continue;
      }
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      // Visually hidden text — one pixel square — is clipped from the eye on
      // purpose; it is there for the screen reader.
      if (rect.width <= 1 && rect.height <= 1) continue;
      // Parked off-screen on purpose: a closed drawer, a toast region, the
      // ghost a drag paints from — anything fixed and entirely out of view.
      if (
        style.position === "fixed" &&
        (rect.left >= vw || rect.right <= 0 || rect.top >= vh || rect.bottom <= 0)
      ) {
        parked.add(el);
        continue;
      }

      if ((rect.right > vw + 1 || rect.left < -1) && !insideSidewaysScroller(el)) {
        outside.add(el);
        // Only the outermost, so a wide card is one line and not fifty.
        if (!el.parentElement || !outside.has(el.parentElement)) offenders.push(describe(el));
      }

      const scrolls = style.overflowX === "auto" || style.overflowX === "scroll";
      if (scrolls && !declaresSideways(el) && el.scrollWidth > el.clientWidth + 1) {
        sideways.push(`${describe(el)} by ${el.scrollWidth - el.clientWidth}px`);
      }

      const clips = style.overflowX === "hidden" || style.overflowX === "clip";
      const text = (el.textContent ?? "").trim();
      if (
        clips &&
        style.textOverflow !== "ellipsis" &&
        el.childElementCount === 0 &&
        text &&
        el.scrollWidth > el.clientWidth + 1
      ) {
        clipped.push(describe(el));
      }
    }

    return {
      pageOverflow: document.documentElement.scrollWidth - vw,
      offenders: offenders.slice(0, 15),
      sideways: sideways.slice(0, 15),
      clipped: clipped.slice(0, 15),
    };
  });
}

/** A project with a ready video, a share link, an invitation, and an admin. */
async function prepare(browser: Browser, prefix: string) {
  const admin = await createActor(browser, prefix);
  await withDb((db) =>
    db
      .collection("user")
      .updateOne({ _id: new ObjectId(admin.userId) }, { $set: { isAdmin: true } }),
  );
  const projectId = await createProject(admin.page, "Responsive");
  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE);
  await waitForUploadsToSettle(admin.page);

  await admin.page.goto(reviewUrl(projectId, videoId));
  await expect(admin.page.getByTestId("review-video")).toBeVisible({ timeout: 30_000 });
  await admin.page.getByRole("button", { name: "Chia sẻ", exact: true }).click();
  const share = admin.page.getByRole("dialog");
  await share.getByRole("combobox").first().click();
  await admin.page.getByRole("option", { name: /Được bình luận/ }).click();
  await share.getByRole("button", { name: "Tạo link" }).click();
  const shareUrl = await share.locator("input[readonly]").inputValue({ timeout: 15_000 });
  await admin.page.keyboard.press("Escape");

  await admin.page.goto(`/projects/${projectId}?tab=members`);
  await admin.page.getByRole("button", { name: /Mời/i }).first().click();
  const invite = admin.page.getByRole("dialog");
  await invite.getByLabel("Tên đăng nhập").fill(`${prefix}-guest@example.com`);
  await invite
    .getByRole("button", { name: /Tạo lời mời|Mời|Tạo/i })
    .first()
    .click();
  const inviteUrl = await invite.locator("input[readonly]").first().inputValue({ timeout: 20_000 });

  return { admin, projectId, videoId, shareUrl, inviteUrl };
}

for (const viewport of VIEWPORTS) {
  test(`every screen fits a ${viewport.name} (${viewport.width}px)`, async ({ browser }) => {
    const { admin, projectId, videoId, shareUrl, inviteUrl } = await prepare(
      browser,
      `fit${viewport.name}`,
    );
    const guestContext = await browser.newContext({ viewport });
    const guest = await guestContext.newPage();
    await admin.page.setViewportSize(viewport);
    if (SHOT_DIR) await mkdir(SHOT_DIR, { recursive: true });

    const screens: Array<{ name: string; page: Page; url: string; ready?: string }> = [
      { name: "sign-in", page: guest, url: "/sign-in" },
      { name: "sign-up", page: guest, url: "/sign-up" },
      { name: "invitation", page: guest, url: new URL(inviteUrl).pathname },
      { name: "review-link", page: guest, url: new URL(shareUrl).pathname, ready: "review-video" },
      { name: "dashboard", page: admin.page, url: "/dashboard" },
      { name: "projects", page: admin.page, url: "/projects" },
      { name: "project", page: admin.page, url: `/projects/${projectId}` },
      { name: "project-queue", page: admin.page, url: `/projects/${projectId}?tab=queue` },
      { name: "project-activity", page: admin.page, url: `/projects/${projectId}?tab=activity` },
      { name: "project-members", page: admin.page, url: `/projects/${projectId}?tab=members` },
      { name: "project-settings", page: admin.page, url: `/projects/${projectId}?tab=settings` },
      {
        name: "video",
        page: admin.page,
        url: reviewUrl(projectId, videoId),
        ready: "review-video",
      },
      { name: "admin", page: admin.page, url: "/admin" },
    ];

    for (const screen of screens) {
      await screen.page.goto(screen.url);
      if (screen.ready) {
        await expect(screen.page.getByTestId(screen.ready)).toBeVisible({ timeout: 30_000 });
      }
      await screen.page.waitForLoadState("networkidle");
      await screen.page.waitForTimeout(400);

      if (SHOT_DIR) {
        await screen.page.screenshot({
          path: path.join(SHOT_DIR, `${screen.name}-${viewport.name}.png`),
          fullPage: true,
        });
      }

      const report = await measure(screen.page);
      console.log(
        `${viewport.name.padEnd(8)} ${screen.name.padEnd(17)} overflow=${report.pageOverflow}` +
          ` outside=${report.offenders.length} sideways=${report.sideways.length}` +
          ` clipped=${report.clipped.length}` +
          ` ${screen.page.url().replace(/^https?:\/\/[^/]+/, "")}`,
      );
      for (const line of report.offenders) console.log(`    outside: ${line}`);
      for (const line of report.sideways) console.log(`    sideways: ${line}`);
      for (const line of report.clipped) console.log(`    clipped: ${line}`);

      const where = `${screen.name} at ${viewport.width}px`;
      expect
        .soft(report.pageOverflow, `${where}: the page scrolls sideways`)
        .toBeLessThanOrEqual(0);
      expect.soft(report.offenders, `${where}: ends outside the viewport`).toEqual([]);
      expect.soft(report.sideways, `${where}: a vertical scroller scrolls sideways`).toEqual([]);
      expect.soft(report.clipped, `${where}: text cut off`).toEqual([]);
    }

    await guestContext.close();
  });
}
