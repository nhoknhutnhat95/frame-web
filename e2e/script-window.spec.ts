import { expect, test } from "@playwright/test";
import {
  cardOfKind,
  createActor,
  createProject,
  reviewUrl,
  uploadVideo,
  waitForUploadsToSettle,
} from "./phase2-helpers";

/**
 * Reading the script beside the thing made from it.
 *
 * A cut is reviewed against the words it came from, so the words open over the
 * player rather than instead of it. That is the whole design: if this were a
 * modal, everything it is for — scrubbing while reading, moving it off the
 * shot you are looking at — would be gone.
 */

test("the script opens over the player, moves, and leaves it working", async ({ browser }) => {
  const admin = await createActor(browser, "scriptwin");
  const projectId = await createProject(admin.page, "Script Beside The Cut");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await admin.page.goto(reviewUrl(projectId, videoId));
  await admin.page.getByRole("button", { name: "Script", exact: true }).click();

  const panel = admin.page.getByTestId("script-window");
  await expect(panel).toBeVisible({ timeout: 20_000 });

  // The document itself, not a placeholder: the same renderer the script's own
  // page uses, so what is read here is what was written.
  await expect(panel.getByTestId("script-stage")).toContainText("MÙA HÈ RỰC RỠ", {
    timeout: 20_000,
  });
  // And it says which version is being read, so nobody has to guess.
  await expect(panel).toContainText(/v1 · Approved/);

  // Moved by its handle, and it stays where it is put.
  const before = await panel.boundingBox();
  const handle = panel.getByTestId("script-window-handle");
  const grip = await handle.boundingBox();
  if (!before || !grip) throw new Error("The panel is not on screen");

  await admin.page.mouse.move(grip.x + 60, grip.y + grip.height / 2);
  await admin.page.mouse.down();
  await admin.page.mouse.move(grip.x + 460, grip.y + 200, { steps: 12 });
  await admin.page.mouse.up();

  const after = await panel.boundingBox();
  if (!after) throw new Error("The panel left the screen");
  expect(after.x).toBeGreaterThan(before.x + 350);
  expect(after.y).toBeGreaterThan(before.y + 150);

  // Nothing underneath is blocked, which is the difference between this and a
  // modal — a dialog with an overlay would swallow this click.
  await admin.page.getByRole("button", { name: "Changes & decisions" }).click();
  await expect(admin.page.getByRole("complementary", { name: "Changes and decisions" })).toBeVisible(
    { timeout: 20_000 },
  );
  await expect(panel).toBeVisible();

  // Read-only: the script's own page is where it is commented on, and this
  // panel says so by sending you there rather than offering a composer.
  await expect(panel.getByLabel("Comment", { exact: true })).toHaveCount(0);

  await panel.getByRole("button", { name: "Close the script" }).click();
  await expect(panel).toBeHidden();
});

test("zooming in pans to the rest of the line rather than losing it", async ({ browser }) => {
  const admin = await createActor(browser, "scriptzoom");
  const projectId = await createProject(admin.page, "Script Zoom");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await admin.page.goto(reviewUrl(projectId, videoId));
  await admin.page.getByRole("button", { name: "Script", exact: true }).click();

  const panel = admin.page.getByTestId("script-window");
  const stage = panel.getByTestId("script-stage");
  await expect(stage).toContainText("MÙA HÈ RỰC RỠ", { timeout: 20_000 });

  /** Where the page sits inside what is holding it, scrolled fully left. */
  const measure = () =>
    stage.evaluate((node) => {
      node.scrollLeft = 0;
      const page = node.querySelector("section.docx");
      if (!page) throw new Error("The document did not render");
      return {
        pageLeft: page.getBoundingClientRect().left,
        stageLeft: node.getBoundingClientRect().left,
        pageWidth: page.getBoundingClientRect().width,
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
      };
    });

  // It opens fitted: nothing to pan to, because nothing hangs off the edge.
  const fitted = await measure();
  expect(fitted.scrollWidth).toBeLessThanOrEqual(fitted.clientWidth + 1);
  await expect(panel.getByRole("button", { name: "Fit the script to the panel" })).toHaveText(
    "100%",
  );

  await panel.getByRole("button", { name: "Zoom in" }).click();
  await panel.getByRole("button", { name: "Zoom in" }).click();
  await panel.getByRole("button", { name: "Zoom in" }).click();

  const zoomed = await measure();
  expect(zoomed.pageWidth).toBeGreaterThan(fitted.pageWidth * 1.4);
  // Now it is wider than the panel, which is the point of zooming in...
  expect(zoomed.scrollWidth).toBeGreaterThan(zoomed.clientWidth);

  // ...and the bug this replaced: the renderer centres the page, so a page too
  // wide for its box hung off *both* sides and the left half could not be
  // scrolled to. Lines began mid-word with no way to reach their start.
  expect(zoomed.pageLeft).toBeGreaterThanOrEqual(zoomed.stageLeft - 1);

  // The percentage is the way back to fitted.
  await panel.getByRole("button", { name: "Fit the script to the panel" }).click();
  const back = await measure();
  expect(back.scrollWidth).toBeLessThanOrEqual(back.clientWidth + 1);

  await panel.getByRole("button", { name: "Zoom out" }).click();
  await expect(panel.getByRole("button", { name: "Fit the script to the panel" })).toHaveText(
    "75%",
  );
});

test("a script is not offered a script of its own", async ({ browser }) => {
  const admin = await createActor(browser, "scriptown");
  const projectId = await createProject(admin.page, "Script Has No Script");

  await admin.page.goto(`/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.reload();

  const scriptId = await cardOfKind(admin.page, "script").getAttribute("data-video-id");
  if (!scriptId) throw new Error("No script card on the board");

  await admin.page.goto(reviewUrl(projectId, scriptId));
  await expect(admin.page.getByRole("button", { name: "Changes & decisions" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(admin.page.getByRole("button", { name: "Script", exact: true })).toHaveCount(0);
});

test("the script is answerable over the API, for clients that render it themselves", async ({
  browser,
}) => {
  const admin = await createActor(browser, "scriptapi");
  const projectId = await createProject(admin.page, "Script Over The API");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.reload();

  const read = (id: string) =>
    admin.page.evaluate(async (target) => {
      const response = await fetch(`/api/videos/${target}/script`);
      return {
        status: response.status,
        body: response.ok ? ((await response.json()) as Record<string, unknown>) : null,
      };
    }, id);

  // The cut knows the words it came from, and says which version they are.
  const forTheCut = await read(videoId);
  expect(forTheCut.status).toBe(200);
  expect(forTheCut.body).toMatchObject({ versionNumber: 1, isApproved: true });
  expect((forTheCut.body?.asset as { id: string }).id).toBeTruthy();

  // A script has no script of its own, and says so as an absence rather than
  // as an empty answer a client would have to interpret.
  const scriptId = await cardOfKind(admin.page, "script").getAttribute("data-video-id");
  expect((await read(scriptId!)).status).toBe(404);
});
