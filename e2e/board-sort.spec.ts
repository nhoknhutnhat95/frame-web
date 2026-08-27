import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  FIXTURE_SCRIPT,
  waitForUploadsToSettle,
} from "./phase2-helpers";

/**
 * What order a board opens in.
 *
 * A board is read by name — somebody wants one particular asset and goes
 * looking for it — so it opens A–Z. Ordering by recency instead moves a card
 * every time anybody uploads, comments or decides, which shuffles the list
 * under the person part-way down it.
 *
 * The two cards here are named and uploaded so that alphabet and recency
 * disagree: the newest is last in the alphabet. An order that matched what was
 * uploaded last would therefore fail, and so would one that simply echoed the
 * insertion order back.
 */

test.describe.configure({ mode: "serial" });

const FIRST_UPLOADED = "Aardvark brief";
const SECOND_UPLOADED = "Zebra brief";

/**
 * Puts a named script on the board and waits for it to be ready.
 *
 * Through the New asset button rather than the board's own file picker: that
 * picker is a single input that keeps its value, so handing it the same
 * fixture twice fires no change event and the second dialog never opens.
 */
async function uploadScriptNamed(page: Page, title: string, expectedCards: number) {
  await page.getByRole("button", { name: "New asset" }).first().click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByLabel("File", { exact: true }).setInputFiles(FIXTURE_SCRIPT);
  // The name is what this test is about, so it is set rather than left to the
  // file — both uploads are the same fixture.
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByRole("button", { name: "Upload" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  await expect(page.locator('[data-testid="video-card"][data-processing="ready"]')).toHaveCount(
    expectedCards,
    { timeout: 180_000 },
  );
  await waitForUploadsToSettle(page);
}

test("a board opens sorted by name, not by what was touched last", async ({ browser }) => {
  const admin = await createActor(browser, "boardsort");
  const projectId = await createProject(admin.page, "Board Sort");

  await admin.page.goto(`/projects/${projectId}`);
  await uploadScriptNamed(admin.page, FIRST_UPLOADED, 1);
  await uploadScriptNamed(admin.page, SECOND_UPLOADED, 2);

  // A first load, with nothing in the URL saying how to sort: the default is
  // what is under test, so it must not be asked for.
  await admin.page.goto(`/projects/${projectId}`);
  const cards = admin.page.locator('[data-testid="video-card"]');
  await expect(cards).toHaveCount(2, { timeout: 20_000 });
  expect(admin.page.url()).not.toContain("sort=");

  await expect(cards.nth(0)).toContainText(FIRST_UPLOADED);
  await expect(cards.nth(1)).toContainText(SECOND_UPLOADED);

  // And the control says so, rather than the board being in one order while
  // the menu claims another.
  await expect(admin.page.getByRole("button", { name: "Name A–Z" })).toBeVisible();

  // Asking for recency flips them, which is what makes the assertion above an
  // assertion about ordering and not about the order things were inserted in.
  await admin.page.getByRole("button", { name: "Name A–Z" }).click();
  await admin.page.getByRole("menuitem", { name: "Recently updated" }).click();

  await expect(cards.nth(0)).toContainText(SECOND_UPLOADED, { timeout: 20_000 });
  await expect(cards.nth(1)).toContainText(FIRST_UPLOADED);
});
