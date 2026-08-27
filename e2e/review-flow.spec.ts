import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createProject, makeAccount, signUp } from "./helpers";
import { uploadMedia } from "./phase2-helpers";

/**
 * Flow 1 from the spec: sign up, create a project, upload a video, review it,
 * comment at a timestamp, reload, and verify clicking the comment seeks back.
 */

const FIXTURE = path.resolve("src/test/fixtures/sample-5s.mp4");

async function uploadAndOpen(page: Page, projectName: string) {
  await createProject(page, projectName);
  await page.getByRole("link", { name: projectName }).first().click();
  await page.waitForURL(/\/projects\//);

  // A card begins with its script; the video is the version after it. The
  // helper walks that, so these tests exercise the flow people actually have.
  const videoId = await uploadMedia(page, FIXTURE);
  await page.locator(`a[href*="/videos/${videoId}"]`).first().click();
  await page.waitForURL(/\/videos\//);
}

async function waitForVideoReady(page: Page) {
  await page.waitForFunction(
    () => {
      const video = document.querySelector<HTMLVideoElement>('[data-testid="review-video"]');
      return video != null && video.readyState >= 1 && Number.isFinite(video.duration);
    },
    undefined,
    { timeout: 30_000 },
  );
}

async function seekTo(page: Page, seconds: number) {
  await page.evaluate(async (target) => {
    const video = document.querySelector<HTMLVideoElement>('[data-testid="review-video"]')!;
    video.currentTime = target;
    await new Promise<void>((resolve) => {
      video.addEventListener("seeked", () => resolve(), { once: true });
      setTimeout(resolve, 5000);
    });
  }, seconds);
}

function currentTime(page: Page) {
  return page.evaluate(
    () => document.querySelector<HTMLVideoElement>('[data-testid="review-video"]')!.currentTime,
  );
}

test.describe("review flow", () => {
  test("uploads, comments at a timestamp, and seeks back to it after reload", async ({ page }) => {
    const account = makeAccount("review");
    await signUp(page, account);
    await uploadAndOpen(page, "Review Flow");

    await waitForVideoReady(page);

    // The video must actually be servable over HTTP Range.
    const duration = await page.evaluate(
      () => document.querySelector<HTMLVideoElement>('[data-testid="review-video"]')!.duration,
    );
    expect(duration).toBeGreaterThan(4);
    expect(duration).toBeLessThan(6);

    await seekTo(page, 2);

    const composer = page.getByLabel("Bình luận", { exact: true });
    await composer.click();
    await composer.fill("Logo appears too late");
    await page.getByRole("button", { name: "Gửi bình luận" }).click();

    await expect(page.getByText("Logo appears too late")).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await waitForVideoReady(page);
    await expect(page.getByText("Logo appears too late")).toBeVisible({ timeout: 15_000 });

    // Move well away, then click the comment's timestamp to jump back.
    await seekTo(page, 0);
    expect(await currentTime(page)).toBeLessThan(0.5);

    await page
      .getByRole("button", { name: /Nhảy tới/ })
      .first()
      .click();

    await expect.poll(async () => currentTime(page), { timeout: 10_000 }).toBeGreaterThan(1.75);
    expect(await currentTime(page)).toBeLessThan(2.25);
  });

  test("jumps from anywhere on a comment, but not from its own controls", async ({ page }) => {
    const account = makeAccount("cardclick");
    await signUp(page, account);
    await uploadAndOpen(page, "Comment Card");
    await waitForVideoReady(page);

    await seekTo(page, 2);
    const composer = page.getByLabel("Bình luận", { exact: true });
    await composer.click();
    await composer.fill("Logo appears too late");
    await page.getByRole("button", { name: "Gửi bình luận" }).click();
    await expect(page.getByText("Logo appears too late")).toBeVisible({ timeout: 15_000 });

    // Reloading clears the selection a freshly posted comment starts with, so
    // what follows exercises the click rather than the state it left behind.
    await page.reload();
    await waitForVideoReady(page);
    await expect(page.getByText("Logo appears too late")).toBeVisible({ timeout: 15_000 });

    // The body text is not a control, and clicking it is what a person does.
    await seekTo(page, 0);
    expect(await currentTime(page)).toBeLessThan(0.5);
    await page.getByText("Logo appears too late").click();
    await expect.poll(async () => currentTime(page), { timeout: 10_000 }).toBeGreaterThan(1.75);
    expect(await currentTime(page)).toBeLessThan(2.25);

    // The card's own controls still belong to themselves: opening the menu
    // must not also move the playhead out from under whoever opened it.
    await seekTo(page, 0);
    await page
      .getByRole("button", { name: /^Thao tác với bình luận/ })
      .first()
      .click();
    await expect(page.getByRole("menuitem", { name: "Sửa" })).toBeVisible();
    expect(await currentTime(page)).toBeLessThan(0.5);
    await page.keyboard.press("Escape");
  });

  test("shows a drawing only on the moment it was drawn on", async ({ page }) => {
    const account = makeAccount("drawmoment");
    await signUp(page, account);
    await uploadAndOpen(page, "Drawing Moment");
    await waitForVideoReady(page);

    // A drawing made at one second in.
    await seekTo(page, 1);
    await page.getByLabel("Vẽ lên nội dung này").click();
    await page.getByLabel("Vẽ hình chữ nhật").click();

    const stage = page.locator('[data-testid="video-stage"]');
    const box = (await stage.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.35);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.65, { steps: 10 });
    await page.mouse.up();
    await page.getByLabel("Bình luận", { exact: true }).fill("Fix this corner");
    await page.getByRole("button", { name: "Gửi bình luận" }).click();
    await expect(page.getByText("Fix this corner")).toBeVisible({ timeout: 15_000 });

    const drawing = page.getByTestId("annotation-stage");

    // Clicking the comment goes to its moment and puts the drawing on screen.
    await page.getByText("Fix this corner").click();
    await expect(drawing).toBeVisible();
    expect(await currentTime(page)).toBeCloseTo(1, 1);

    // Moving off that moment takes it away again. This is the part that was
    // wrong: the drawing was only ever hidden *while playing*, so for anybody
    // paused — which is what clicking a comment leaves you — it stayed on
    // screen over every frame they scrubbed to afterwards.
    await seekTo(page, 4);
    await expect(drawing).toHaveCount(0);

    // Coming back to it brings it back.
    await seekTo(page, 1);
    await expect(drawing).toBeVisible();

    // And playing past it, then stopping, does not resurrect it. Pausing used
    // to re-enter the branch that kept it visible.
    await page.getByRole("button", { name: "Phát", exact: true }).first().click();
    await page.waitForTimeout(2500);
    await page.evaluate(() => {
      document.querySelector<HTMLVideoElement>('[data-testid="review-video"]')!.pause();
    });
    await expect(drawing).toHaveCount(0);
  });

  test("keeps a drawing anchored to the video across a resize", async ({ page }) => {
    const account = makeAccount("draw");
    await signUp(page, account);
    await uploadAndOpen(page, "Drawing Flow");
    await waitForVideoReady(page);

    await page.getByLabel("Vẽ lên nội dung này").click();
    await page.getByLabel("Vẽ hình chữ nhật").click();

    const stage = page.locator('[data-testid="video-stage"]');
    const box = (await stage.boundingBox())!;

    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.35);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.65, { steps: 12 });
    await page.mouse.up();

    await page.getByLabel("Bình luận", { exact: true }).fill("Crop this area");
    await page.getByRole("button", { name: "Gửi bình luận" }).click();
    await expect(page.getByText("Crop this area")).toBeVisible({ timeout: 15_000 });

    // Select the comment so its annotation renders.
    await page.getByText("Crop this area").click();
    const rect = page.locator('[data-testid="video-stage"] svg rect');
    await expect(rect).toBeVisible();

    /** Rect position expressed as a fraction of the rendered video rectangle. */
    async function relativeGeometry() {
      return page.evaluate(() => {
        const svgRect = document.querySelector('[data-testid="video-stage"] svg rect')!;
        const video = document.querySelector<HTMLVideoElement>('[data-testid="review-video"]')!;
        const container = document
          .querySelector('[data-testid="video-stage"]')!
          .getBoundingClientRect();

        // Recompute the letterboxed picture area for the current layout.
        const ratio = video.videoWidth / video.videoHeight;
        const containerRatio = container.width / container.height;
        const width = ratio > containerRatio ? container.width : container.height * ratio;
        const height = ratio > containerRatio ? container.width / ratio : container.height;
        const left = (container.width - width) / 2;
        const top = (container.height - height) / 2;

        const x = Number(svgRect.getAttribute("x"));
        const y = Number(svgRect.getAttribute("y"));
        const w = Number(svgRect.getAttribute("width"));
        const h = Number(svgRect.getAttribute("height"));

        return {
          x: (x - left) / width,
          y: (y - top) / height,
          width: w / width,
          height: h / height,
        };
      });
    }

    const before = await relativeGeometry();
    expect(before.width).toBeGreaterThan(0.05);

    await page.setViewportSize({ width: 900, height: 700 });
    await page.waitForTimeout(600);
    const afterShrink = await relativeGeometry();

    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.waitForTimeout(600);
    const afterGrow = await relativeGeometry();

    // The drawing must stay on the same part of the picture at every size.
    for (const after of [afterShrink, afterGrow]) {
      expect(Math.abs(after.x - before.x)).toBeLessThan(0.02);
      expect(Math.abs(after.y - before.y)).toBeLessThan(0.02);
      expect(Math.abs(after.width - before.width)).toBeLessThan(0.02);
      expect(Math.abs(after.height - before.height)).toBeLessThan(0.02);
    }
  });
});
