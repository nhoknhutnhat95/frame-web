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
  cardOfKind,
  uploadNextVersion,
  waitForVersionCount,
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

/** Adds a version to the cut already on the board. */
async function uploadAnotherVersion(page: Page, note: string) {
  await uploadNextVersion(page, "video", FIXTURE, note);
}

async function openCardMenu(page: Page, kind = "video") {
  // Named, not positional: the board groups by script, so the first card on it
  // is the words rather than the work.
  await cardOfKind(page, kind).click({ button: "right" });
  return page.getByRole("menuitem");
}

test("a single version downloads without asking which", async ({ browser }) => {
  const admin = await createActor(browser, "dlone");
  const projectId = await createProject(admin.page, "Download One");

  await admin.page.goto(`/projects/${projectId}`);
  // One asset with one version. A cut is a card of its own, so a card only
  // ever gets the submenu once it has been revised.
  await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  await openCardMenu(admin.page, "script");
  const [download] = await Promise.all([
    admin.page.waitForEvent("download", { timeout: 30_000 }),
    admin.page.getByRole("menuitem", { name: "Tải xuống" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("sample-script.docx");
});

test("several versions become a submenu, and each row fetches its own", async ({ browser }) => {
  const admin = await createActor(browser, "dlmany");
  const projectId = await createProject(admin.page, "Download Many");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await uploadAnotherVersion(admin.page, "Second pass");
  await waitForVersionCount(videoId, 2);
  await uploadAnotherVersion(admin.page, "Third pass");
  await waitForVersionCount(videoId, 3);
  await admin.page.reload();

  // Clicking Download now opens a choice rather than acting.
  await openCardMenu(admin.page);
  await admin.page.getByRole("menuitem", { name: "Tải xuống" }).hover();
  // Three rows, all of them cuts. The script is a card of its own, and its
  // versions are not mixed into this list — which is why the number alone
  // names a row again.
  await expect(admin.page.getByRole("menuitem", { name: /^v3/ })).toBeVisible({
    timeout: 10_000,
  });

  const rows = await admin.page.getByRole("menuitem").allInnerTexts();
  const versions = rows.filter((row) => /^v\d/.test(row));
  // Newest first, and each says how big it is.
  expect(versions).toHaveLength(3);
  expect(versions[0]).toMatch(/^v3 · Hiện tại/);
  expect(versions.every((row) => /\d+(\.\d+)? [KMG]?B/.test(row))).toBe(true);

  // Each row has to ask for its own version. Collected by the URL the browser
  // was sent to, because the same fixture is uploaded three times and the file
  // sizes cannot tell them apart.
  const asked: string[] = [];
  for (const label of ["v1", "v2", "v3"]) {
    await admin.page.keyboard.press("Escape");
    await openCardMenu(admin.page);
    await admin.page.getByRole("menuitem", { name: "Tải xuống" }).hover();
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
  const projectId = await createProject(admin.page, "Download Privacy");
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await uploadAnotherVersion(admin.page, "Internal only");
  await waitForVersionCount(videoId, 2);

  // The script was approved, so they see it — they approved it. Neither cut
  // reached the client stage, so the cut's card is absent entirely: not an
  // empty card, and no version list to disclose how many cuts exist.
  await client.page.goto(`/projects/${projectId}`);
  await expect(client.page.getByTestId("video-card")).toHaveCount(1, { timeout: 20_000 });
  await expect(cardOfKind(client.page, "script")).toHaveCount(1);
  await expect(cardOfKind(client.page, "video")).toHaveCount(0);
});
