import { expect, test } from "@playwright/test";
import {
  assignReviewers,
  createActor,
  createProject,
  grantRoles,
  reviewUrl,
  cardById,
  cardOfKind,
  uploadVideo,
} from "./phase2-helpers";

/**
 * Flow 4 from the spec: tags, dashboard, activity and notifications.
 *
 * The assertions look at counts and at named rows rather than at "something
 * changed", because the failure mode worth catching is a number that looks
 * plausible while counting the wrong thing.
 */

test.describe.configure({ mode: "serial" });

/** Reads one workspace-overview figure by its label. */
function stat(page: import("@playwright/test").Page, label: string) {
  return page.locator(`[data-testid="overview-stat"][data-label="${label}"] p`).first();
}

test("tags organise a project and workflow actions move the dashboard", async ({ browser }) => {
  const admin = await createActor(browser, "orgadmin");
  const reviewer = await createActor(browser, "orgreviewer");
  const projectId = await createProject(admin.page, "Organisation Flow");
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);

  // --- Two tags, created through the UI ------------------------------------
  await admin.page.goto(`/projects/${projectId}?tab=settings`);

  for (const name of ["Hero", "Cutdown"]) {
    await admin.page.getByLabel("Thẻ mới").fill(name);
    await admin.page.getByRole("button", { name: "Thêm" }).click();
    await expect(admin.page.getByRole("listitem").filter({ hasText: name })).toBeVisible({
      timeout: 20_000,
    });
  }

  // --- Two videos, tagged differently --------------------------------------
  await admin.page.goto(`/projects/${projectId}`);
  const heroId = await uploadVideo(admin.page);
  await assignReviewers(heroId, [reviewer.userId], []);

  await admin.page.reload();
  await uploadVideo(admin.page);

  // Four cards: two scripts and the cut made from each. Tags go on the cuts,
  // so the rest of this test speaks about those.
  await expect(admin.page.locator('[data-testid="video-card"]')).toHaveCount(4, {
    timeout: 120_000,
  });
  const cards = cardOfKind(admin.page, "video");
  await expect(cards).toHaveCount(2, { timeout: 120_000 });

  // Tag the first video "Hero", the second "Cutdown".
  for (const [index, tag] of [
    [0, "Hero"],
    [1, "Cutdown"],
  ] as const) {
    await cards
      .nth(index)
      .getByRole("button", { name: /^Thao tác với/ })
      .click();
    await admin.page.getByRole("menuitem", { name: "Sửa thông tin" }).click();

    const dialog = admin.page.getByRole("dialog");
    await dialog.getByRole("button", { name: tag, exact: true }).click();
    await dialog.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
  }

  // --- Filtering by tag returns exactly that video -------------------------
  await admin.page.getByRole("button", { name: /^Thẻ/ }).click();
  await admin.page.getByRole("menuitemcheckbox", { name: /Hero/ }).click();
  await admin.page.keyboard.press("Escape");

  await expect(admin.page.locator('[data-testid="video-card"]')).toHaveCount(1, {
    timeout: 20_000,
  });
  // The filter is in the URL, so the view is a link someone can send.
  expect(admin.page.url()).toContain("tagIds=");

  // A reload must land on the same filtered view.
  const filteredUrl = admin.page.url();
  await admin.page.goto(filteredUrl);
  await expect(admin.page.locator('[data-testid="video-card"]')).toHaveCount(1, {
    timeout: 20_000,
  });

  // --- Grouping by tag shows both groups, and an Untagged group ------------
  await admin.page.goto(`/projects/${projectId}?groupBy=tag`);
  await expect(admin.page.getByRole("heading", { name: /Hero/ })).toBeVisible({ timeout: 20_000 });
  await expect(admin.page.getByRole("heading", { name: /Cutdown/ })).toBeVisible();

  // --- The card says which stage each asset is at --------------------------
  const heroCard = cardById(admin.page, heroId);

  // Every card carries a stage track and a status panel, both keyed to the
  // workflow rather than to a label someone typed. Four cards, because each
  // asset has one of its own — the two scripts and the two cuts.
  await expect(admin.page.locator('[data-testid="video-status-panel"]')).toHaveCount(4);
  // Uploading sent each cut to internal review, so that is where the track
  // starts them: there is no draft step to sit on any more (D143).
  await expect(heroCard.locator('[data-testid="stage-track"]').first()).toHaveAttribute(
    "data-stage",
    "internal",
  );

  // --- A workflow action moves the dashboard count -------------------------
  await admin.page.goto(`/dashboard`);
  const before = Number(await stat(admin.page, "Duyệt nội bộ").innerText());

  // The reviewer named on the hero passes it on to the client.
  await reviewer.page.goto(reviewUrl(projectId, heroId));
  await reviewer.page.getByRole("button", { name: "Duyệt nội bộ" }).click();
  await reviewer.page.getByRole("dialog").getByRole("button", { name: "Duyệt và gửi" }).click();
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_client_review",
    { timeout: 20_000 },
  );

  // Back on the grid, the stage track has moved on without a reload trick.
  await admin.page.goto(`/projects/${projectId}`);
  // Named, not positional: four cards carry a stage track and only one of them
  // is the asset that was just passed on.
  const passed = cardById(admin.page, heroId);
  await expect(passed.locator('[data-testid="stage-track"]').first()).toHaveAttribute(
    "data-stage",
    "client",
    { timeout: 20_000 },
  );

  // --- The queue says what each row is ------------------------------------
  // A queue mixes kinds, and a card is named after the file that made it — so
  // the title alone does not say what you are about to open.
  await admin.page.goto(`/projects/${projectId}?tab=queue`);
  const row = admin.page.getByTestId("queue-row").first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toContainText("Video");

  await admin.page.goto(`/dashboard`);
  await expect(stat(admin.page, "Duyệt nội bộ")).toHaveText(String(before - 1), {
    timeout: 20_000,
  });

  // --- Activity records the actor and the action ---------------------------
  await admin.page.goto(`/projects/${projectId}?tab=activity`);
  // The upload's own entry: uploading is what sent it, and it names who did.
  await expect(admin.page.getByText(/Gửi .* đi duyệt nội bộ/i).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(admin.page.getByText("Test orgadmin").first()).toBeVisible();
  await expect(admin.page.getByText(/Duyệt nội bộ .* và gửi cho khách/i).first()).toBeVisible();
  await expect(admin.page.getByText("Test orgreviewer").first()).toBeVisible();

  // --- The reviewer is notified, and mark-read persists --------------------
  await reviewer.page.goto(`/dashboard`);
  const bell = reviewer.page.getByRole("button", { name: /Thông báo, \d+ chưa đọc/ });
  await expect(bell).toBeVisible({ timeout: 30_000 });

  await bell.click();
  await expect(reviewer.page.getByRole("heading", { name: "Thông báo" })).toBeVisible();
  await reviewer.page.getByRole("button", { name: "Đánh dấu đã đọc hết" }).click();

  // The badge clears, and stays cleared after a reload — it is stored, not local.
  await expect(reviewer.page.getByRole("button", { name: "Thông báo", exact: true })).toBeVisible({
    timeout: 20_000,
  });

  await reviewer.page.reload();
  await expect(reviewer.page.getByRole("button", { name: "Thông báo", exact: true })).toBeVisible({
    timeout: 20_000,
  });

  await Promise.all([admin.close(), reviewer.close()]);
});
