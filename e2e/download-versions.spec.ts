import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE,
  grantRoles,
  uploadVideo,
  waitForUploadsToSettle,
  waitForVersionCount,
  workspaceSlugOf,
} from "./phase2-helpers";

/**
 * Downloading a particular version.
 *
 * One version is one click; several become a submenu. The half worth driving
 * through the browser is that each row asks for its own version — a submenu
 * that lists three and always fetches the newest looks entirely correct until
 * somebody opens the file.
 */

test.describe.configure({ mode: "serial" });

/** Adds a version to the video already on the board. */
async function uploadAnotherVersion(page: Page, note: string) {
  await page.getByRole("button", { name: "New asset" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("File", { exact: true }).setInputFiles(FIXTURE);
  await dialog.getByLabel("This upload is").click();
  await page.getByRole("option", { name: /new version of something already here/ }).click();
  await dialog.getByLabel("Asset", { exact: true }).click();
  await page.getByRole("option").first().click();
  await dialog.getByLabel("What changed").fill(note);
  await dialog.getByRole("button", { name: "Upload" }).click();
  await waitForUploadsToSettle(page);
}

async function openCardMenu(page: Page) {
  await page.getByTestId("video-card").first().click({ button: "right" });
  return page.getByRole("menuitem");
}

test("a single version downloads without asking which", async ({ browser }) => {
  const admin = await createActor(browser, "dlone");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Download One");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await openCardMenu(admin.page);
  const [download] = await Promise.all([
    admin.page.waitForEvent("download", { timeout: 30_000 }),
    admin.page.getByRole("menuitem", { name: "Download" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("sample-5s.mp4");
});

test("several versions become a submenu, and each row fetches its own", async ({ browser }) => {
  const admin = await createActor(browser, "dlmany");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Download Many");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await uploadAnotherVersion(admin.page, "Second pass");
  await waitForVersionCount(videoId, 2);
  await uploadAnotherVersion(admin.page, "Third pass");
  await waitForVersionCount(videoId, 3);
  await admin.page.reload();

  // Clicking Download now opens a choice rather than acting.
  await openCardMenu(admin.page);
  await admin.page.getByRole("menuitem", { name: "Download" }).hover();
  await expect(admin.page.getByRole("menuitem", { name: /^v3/ })).toBeVisible({ timeout: 10_000 });

  const rows = await admin.page.getByRole("menuitem").allInnerTexts();
  const versions = rows.filter((row) => /^v\d/.test(row));
  // Newest first, and each says how big it is.
  expect(versions).toHaveLength(3);
  expect(versions[0]).toMatch(/^v3 · Current/);
  expect(versions.every((row) => /\d+(\.\d+)? [KMG]?B/.test(row))).toBe(true);

  // Each row has to ask for its own version. Collected by the URL the browser
  // was sent to, because the same fixture is uploaded three times and the file
  // sizes cannot tell them apart.
  const asked: string[] = [];
  for (const label of ["v1", "v2", "v3"]) {
    await admin.page.keyboard.press("Escape");
    await openCardMenu(admin.page);
    await admin.page.getByRole("menuitem", { name: "Download" }).hover();
    const [download] = await Promise.all([
      admin.page.waitForEvent("download", { timeout: 30_000 }),
      admin.page
        .getByRole("menuitem", { name: new RegExp(`^${label}`) })
        .first()
        .click(),
    ]);
    asked.push(download.url().split("/assets/")[1].split("/")[0]);
  }

  expect(new Set(asked).size).toBe(3);
});

test("a client reviewer is not offered versions they cannot see", async ({ browser }) => {
  const admin = await createActor(browser, "dlclientadmin");
  const client = await createActor(browser, "dlclient");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Download Privacy");
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await uploadAnotherVersion(admin.page, "Internal only");
  await waitForVersionCount(videoId, 2);

  // Neither version reached the client stage, so the board holds nothing for
  // them — and no version list to disclose how many cuts exist.
  await client.page.goto(`/w/${slug}/projects/${projectId}`);
  await expect(client.page.getByTestId("video-card")).toHaveCount(0, { timeout: 20_000 });
});
