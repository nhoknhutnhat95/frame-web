import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE,
  grantRoles,
  uploadMedia,
  uploadVideo,
  FIXTURE_SCRIPT,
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
  // A card with one version is now a card that is still only its script: the
  // media arrives as the version after it, so anything with a cut on it has
  // two and gets the submenu the next test covers.
  await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  await openCardMenu(admin.page);
  const [download] = await Promise.all([
    admin.page.waitForEvent("download", { timeout: 30_000 }),
    admin.page.getByRole("menuitem", { name: "Download" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("sample-script.docx");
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
  // Four rows: the script the card began with, and three cuts after it. The
  // cuts are their own line of versions, so they run v1..v3 and the script is
  // a v1 of its own — which is why every row has to name its kind.
  await expect(admin.page.getByRole("menuitem", { name: /^Video v3/ })).toBeVisible({
    timeout: 10_000,
  });

  const rows = await admin.page.getByRole("menuitem").allInnerTexts();
  const versions = rows.filter((row) => /^(Video|Script|Audio|Image) v\d/.test(row));
  // Newest first, and each says how big it is.
  expect(versions).toHaveLength(4);
  expect(versions[0]).toMatch(/^Video v3 · Current/);
  expect(versions.every((row) => /\d+(\.\d+)? [KMG]?B/.test(row))).toBe(true);
  // Two rows are numbered v1. Nothing but the kind separates them.
  expect(versions.filter((row) => /v1/.test(row))).toHaveLength(2);

  // Each row has to ask for its own version. Collected by the URL the browser
  // was sent to, because the same fixture is uploaded three times and the file
  // sizes cannot tell them apart.
  const asked: string[] = [];
  for (const label of ["Script v1", "Video v1", "Video v2", "Video v3"]) {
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

  expect(new Set(asked).size).toBe(4);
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
