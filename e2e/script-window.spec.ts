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
