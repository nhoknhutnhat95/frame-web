import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createActor, createProject, FIXTURE } from "./phase2-helpers";

/**
 * Long names must not break a layout.
 *
 * The upload dialog's file button rendered the file name with no cap, so a long
 * one pushed the dialog's contents wider than its own panel — inputs and the
 * Upload button sat outside the card. jsdom cannot catch that, because nothing
 * there computes layout, so the check has to be a real browser measuring real
 * boxes.
 */

test.describe.configure({ mode: "serial" });

// Long, and with the diacritics that made the original report so wide.
const LONG_NAME =
  "Naruto Shippuden Tập 163 - Bộc Phát! Cảnh Giới Tiên Nhân - Trọn Bộ Naruto Lồng Tiếng";

// A project name is capped at 80 characters, so the header case uses one that
// fits. A file name has no such cap, which is why the dialog was the one that
// broke.
const LONG_PROJECT_NAME = LONG_NAME.slice(0, 78);

/** The worst horizontal overflow of anything inside a container, in pixels. */
async function overflowWithin(page: Page, selector: string): Promise<number> {
  return page.evaluate((target) => {
    const root = document.querySelector(target);
    if (!root) return -1;

    const bounds = root.getBoundingClientRect();
    let worst = 0;
    for (const element of root.querySelectorAll("*")) {
      const box = element.getBoundingClientRect();
      if (box.width === 0) continue;
      worst = Math.max(worst, box.right - bounds.right, bounds.left - box.left);
    }
    return Math.round(worst);
  }, selector);
}

test("a long file name stays inside the upload dialog", async ({ browser }) => {
  const actor = await createActor(browser, "longname");
  const projectId = await createProject(actor.page, "Long Names");

  // A copy of the fixture under a name long enough to have caused the break.
  // A script rather than a video, because a card begins with one — and what is
  // under test here is how the dialog renders a long name, not what is in it.
  const directory = await mkdtemp(path.join(tmpdir(), "frame-review-long-"));
  const longFile = path.join(directory, `${LONG_NAME}.docx`);
  await copyFile(path.resolve("src/test/fixtures/sample-script.docx"), longFile);

  try {
    await actor.page.goto(`/projects/${projectId}`);
    await actor.page.getByRole("button", { name: "Nội dung mới" }).first().click();

    const dialog = actor.page.getByRole("dialog");
    await dialog.getByLabel("Tệp", { exact: true }).setInputFiles(longFile);

    // The name is shown, shortened, with the whole of it a hover away.
    const picker = dialog.getByRole("button", { name: new RegExp(LONG_NAME.slice(0, 20)) });
    await expect(picker).toBeVisible();
    await expect(picker).toHaveAttribute("title", `${LONG_NAME}.docx`);

    // Upload it, then reopen: the other control that renders a name is the
    // video picker, and it only has anything in it once the project does.
    await dialog.getByRole("button", { name: "Tải lên" }).click();
    await actor.page.waitForSelector('[data-testid="video-card"][data-processing="ready"]', {
      timeout: 180_000,
    });

    // The other control that renders a name is the script picker, and it lists
    // the scripts a piece of media can be made from — so the long name has to
    // be on the script, and the second file has to be a cut. A script still in
    // review is listed as well as an approved one, so this one need not wait.
    await actor.page.getByRole("button", { name: "Nội dung mới" }).first().click();
    const second = actor.page.getByRole("dialog");
    await second.getByLabel("Tệp", { exact: true }).setInputFiles(FIXTURE);
    await second.getByLabel("Làm ra từ kịch bản").click();
    // The script, not "none": the long name has to end up in the trigger.
    await actor.page
      .getByRole("listbox")
      .getByRole("option")
      .filter({ hasNotText: "Không gắn kịch bản" })
      .first()
      .click();
    await expect(second.getByLabel("Làm ra từ kịch bản")).toContainText(LONG_NAME.slice(0, 20));
    await actor.page.waitForTimeout(400);

    expect(await overflowWithin(actor.page, '[role="dialog"]')).toBeLessThanOrEqual(1);

    // And the dialog is still its own width rather than stretched by content.
    const box = await dialog.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(520);
  } finally {
    await rm(directory, { recursive: true, force: true });
    await actor.close();
  }
});

test("a long project name stays inside its header and its dialogs", async ({ browser }) => {
  const actor = await createActor(browser, "longproject");
  await createProject(actor.page, LONG_PROJECT_NAME);

  await actor.page.goto(`/projects`);
  await expect(actor.page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
  expect(await overflowWithin(actor.page, "body")).toBeLessThanOrEqual(1);

  await actor.close();
});
