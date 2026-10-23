import { expect, test } from "@playwright/test";
import { createActor, createProject, grantRoles } from "./phase2-helpers";

/**
 * Script links (D154).
 *
 * A card that is only a web address — a script kept in Google Docs, say —
 * added from the board's own menu and opened in a new tab. It has no file, so
 * it never reaches a client.
 */

test("a script link goes on the board and opens in a new tab", async ({ browser }) => {
  const admin = await createActor(browser, "scriptlink");
  const projectId = await createProject(admin.page, "Script Links");
  await admin.page.goto(`/projects/${projectId}`);

  // The board's own menu: a right-click on the board rather than on a card.
  await admin.page.getByText("Chưa có gì ở đây").click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Link kịch bản…" }).click();

  // A page of this app, so the test never reaches out to the internet.
  const address = new URL("/api/health", admin.page.url()).toString();
  const dialog = admin.page.getByRole("dialog");
  await dialog.getByLabel("Đường link").fill(address);
  await dialog.getByLabel("Tên").fill("Kịch bản tập 1");
  await dialog.getByRole("button", { name: "Thêm" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const card = admin.page.locator('[data-testid="video-card"][data-kind="link"]');
  await expect(card).toHaveCount(1, { timeout: 20_000 });
  await expect(card).toContainText("Kịch bản tập 1");
  await expect(card).toContainText("Link");

  const [tab] = await Promise.all([
    admin.page.context().waitForEvent("page"),
    card.getByRole("link", { name: "Mở Kịch bản tập 1 ở tab mới" }).click(),
  ]);
  await tab.waitForLoadState();
  expect(tab.url()).toBe(address);
  // The board stays where it was.
  expect(admin.page.url()).toContain(`/projects/${projectId}`);

  // A client on the same project is shown nothing of it.
  const client = await createActor(browser, "scriptlinkclient");
  await grantRoles(projectId, client.userId, ["client_reviewer"]);
  await client.page.goto(`/projects/${projectId}`);
  await expect(
    client.page.getByText("Chưa có gì được chia sẻ với bạn trong dự án này."),
  ).toBeVisible({ timeout: 20_000 });
  await expect(client.page.locator('[data-testid="video-card"]')).toHaveCount(0);
});
