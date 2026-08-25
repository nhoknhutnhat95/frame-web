import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createProject,
  grantRoles,
  uploadMedia,
  waitForUploadsToSettle,
  workspaceSlugOf,
  FIXTURE,
} from "./phase2-helpers";

/**
 * The list layout, and the rating column in it.
 *
 * The table is worth driving rather than eyeballing because its columns are a
 * shared grid template across three components — the header, an asset row and a
 * folder row — and nothing in the type system makes them agree. The rating is
 * worth driving because the number on screen is an average across everybody,
 * which is not what the person clicking just sent.
 */

test.describe.configure({ mode: "serial" });

/** The layout is a personal preference, kept in storage rather than the URL. */
async function useListLayout(page: Page) {
  await page.evaluate(() => {
    localStorage.setItem(
      "frame-review:board-appearance",
      JSON.stringify({
        layout: "list",
        cardSize: "m",
        aspect: "wide",
        scale: "fit",
        showInfo: true,
        titleLines: 1,
      }),
    );
  });
}

test("the list layout is a table with a heading over every column", async ({ browser }) => {
  const admin = await createActor(browser, "listcols");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "List Columns");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  await uploadMedia(admin.page, FIXTURE);
  await waitForUploadsToSettle(admin.page);

  await useListLayout(admin.page);
  await admin.page.reload();

  const header = admin.page.getByTestId("asset-table-header");
  await expect(header).toBeVisible();
  await expect(header).toContainText("Name");
  await expect(header).toContainText("Status");
  await expect(header).toContainText("Date Uploaded");
  await expect(header).toContainText("Uploader");
  await expect(header).toContainText("Comments");
  await expect(header).toContainText("Rating");
  await expect(header).toContainText("File Size");
  await expect(header).toContainText("Notes");

  // Drawn once, above the groups, rather than repeated per group.
  await expect(header).toHaveCount(1);

  // The heading and the row are separate components sharing one grid template.
  // If they ever stop agreeing, the columns stop lining up — so compare the
  // computed template rather than trusting that they both import the constant.
  const templates = await admin.page.evaluate(() => {
    const read = (element: Element | null) =>
      element == null ? null : getComputedStyle(element).gridTemplateColumns;
    return {
      header: read(document.querySelector('[data-testid="asset-table-header"]')),
      row: read(document.querySelector('[data-testid="video-card"]')),
    };
  });
  expect(templates.row).not.toBeNull();
  expect(templates.row).toBe(templates.header);

  // The grid layout has no such heading, so the table cannot leak into it.
  await admin.page.evaluate(() => localStorage.removeItem("frame-review:board-appearance"));
  await admin.page.reload();
  await expect(admin.page.getByTestId("asset-table-header")).toHaveCount(0);
});

test("somebody who cannot upload can still press things", async ({ browser }) => {
  // Found by the rating test, and nothing to do with ratings: the project
  // screen is one big react-dropzone root, and asking it to be `disabled` puts
  // `aria-disabled="true"` on that root. Everything inside a project — every
  // button, every link, every menu — then reads as disabled to assistive
  // technology and to anything else that respects ARIA, for everybody who may
  // not upload. Which is every reviewer and every client.
  const admin = await createActor(browser, "ariaowner");
  const reviewer = await createActor(browser, "ariarev");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Aria");
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  await uploadMedia(admin.page, FIXTURE);
  await waitForUploadsToSettle(admin.page);

  await reviewer.page.goto(`/w/${slug}/projects/${projectId}`);
  await expect(reviewer.page.getByTestId("video-card").first()).toBeVisible();

  // Nothing on the page claims to be disabled.
  await expect(reviewer.page.locator('[aria-disabled="true"]')).toHaveCount(0);

  // And an ordinary control actually responds. This is the assertion that
  // fails on the old code: the click is refused with "element is not enabled"
  // against a button whose own `disabled` is false.
  await reviewer.page
    .getByRole("button", { name: /^Actions for/ })
    .first()
    .click();
  await expect(reviewer.page.getByRole("menuitem").first()).toBeVisible();
  await reviewer.page.keyboard.press("Escape");
});

test("rating shows the team's average and takes your own score", async ({ browser }) => {
  const admin = await createActor(browser, "ratingadmin");
  const reviewer = await createActor(browser, "ratingreviewer");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Rating");
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  await uploadMedia(admin.page, FIXTURE);
  await waitForUploadsToSettle(admin.page);

  await useListLayout(admin.page);
  await admin.page.reload();

  const stars = admin.page.getByTestId("rating-stars").first();
  await expect(stars).toHaveAttribute("data-average", "");

  await admin.page.getByRole("button", { name: "Rate 5 out of 5" }).first().click();
  await expect(stars).toHaveAttribute("data-average", "5");
  await expect(stars).toHaveAttribute("data-mine", "5");

  // It is stored, not merely drawn.
  await admin.page.reload();
  await expect(admin.page.getByTestId("rating-stars").first()).toHaveAttribute("data-mine", "5");

  // A second person's score moves the average without touching the first.
  await useListLayout(reviewer.page);
  await reviewer.page.goto(`/w/${slug}/projects/${projectId}`);
  const reviewerStars = reviewer.page.getByTestId("rating-stars").first();
  await expect(reviewerStars).toHaveAttribute("data-average", "5");
  // The average is everybody's; "mine" is empty until they say something.
  await expect(reviewerStars).toHaveAttribute("data-mine", "");

  await reviewer.page.getByRole("button", { name: "Rate 3 out of 5" }).first().click();
  await expect(reviewerStars).toHaveAttribute("data-average", "4");
  await expect(reviewerStars).toHaveAttribute("data-mine", "3");

  // And the first person still sees their own 5 behind the new average.
  await admin.page.reload();
  const adminStars = admin.page.getByTestId("rating-stars").first();
  await expect(adminStars).toHaveAttribute("data-average", "4");
  await expect(adminStars).toHaveAttribute("data-mine", "5");

  // Clicking the score you already gave takes it back, rather than setting it
  // again — without which a mistaken rating drags the average for good.
  await admin.page.getByRole("button", { name: "Clear your rating of 5" }).first().click();
  await expect(adminStars).toHaveAttribute("data-mine", "");
  await expect(adminStars).toHaveAttribute("data-average", "3");
});

test("somebody who may only look gets stars they cannot press", async ({ browser }) => {
  const admin = await createActor(browser, "ratingowner");
  const viewer = await createActor(browser, "ratingviewer");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Rating Viewer");
  await grantRoles(projectId, viewer.userId, ["viewer"]);

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  await uploadMedia(admin.page, FIXTURE);
  await waitForUploadsToSettle(admin.page);
  await useListLayout(admin.page);
  await admin.page.reload();
  await admin.page.getByRole("button", { name: "Rate 4 out of 5" }).first().click();

  await useListLayout(viewer.page);
  await viewer.page.goto(`/w/${slug}/projects/${projectId}`);

  // They see what the team thought.
  await expect(viewer.page.getByTestId("rating-stars").first()).toHaveAttribute(
    "data-average",
    "4",
  );
  // And cannot change it: the stars are drawn, not offered.
  await expect(viewer.page.getByRole("button", { name: /out of 5$/ })).toHaveCount(0);

  // Nor through the route behind them: hiding a control is a courtesy, not a
  // permission, and a read-only member posting the request directly must be
  // turned away by the server.
  const videoId = await viewer.page
    .locator('a[href*="/videos/"]')
    .first()
    .getAttribute("href")
    .then((href) => href!.split("/videos/")[1].split(/[?#]/)[0]);

  const refused = await viewer.page.evaluate(async (id) => {
    const response = await fetch(`/api/videos/${id}/rating`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ value: 1 }),
    });
    return response.status;
  }, videoId);
  expect(refused).toBe(403);

  // And the average is untouched.
  await viewer.page.reload();
  await expect(viewer.page.getByTestId("rating-stars").first()).toHaveAttribute(
    "data-average",
    "4",
  );
});
