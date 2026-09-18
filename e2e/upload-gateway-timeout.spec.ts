import { expect, test } from "@playwright/test";
import { createActor, createProject, uploadVideo, waitForUploadsToSettle } from "./phase2-helpers";

/**
 * An upload whose last answer is lost on the way back.
 *
 * Finishing an upload is one request that does the slow part — assembling the
 * file, probing it, cutting its poster and storyboard — and the proxy in front
 * does not wait for it forever. Cloudflare answers 524 after 125 seconds while
 * the server behind it carries on and finishes the upload anyway. The tray took
 * the 524 at its word: it called the upload failed and offered a retry that
 * would have sent the whole file again as a second copy, and a reload showed
 * the file had been there all along.
 *
 * Reproduced the way the edge does it: every upload's first `/complete` goes
 * through to the server and is carried out in full, and the browser is then
 * told 524 instead of the answer.
 */
test("an upload is not called failed because a gateway stopped waiting", async ({ browser }) => {
  const admin = await createActor(browser, "gateway524");
  const projectId = await createProject(admin.page, "Gateway Timeout");
  await admin.page.goto(`/projects/${projectId}`);

  const answered = new Set<string>();
  let lost = 0;
  await admin.page.route("**/api/uploads/*/complete", async (route) => {
    const url = route.request().url();
    if (answered.has(url)) {
      await route.continue();
      return;
    }
    answered.add(url);
    // The server does all of it; only its answer goes missing.
    await route.fetch();
    lost += 1;
    await route.fulfill({
      status: 524,
      contentType: "text/html",
      body: "<!DOCTYPE html><title>524: A timeout occurred</title>",
    });
  });

  // Waits for exactly one new card, ready: a retry that re-sent the file would
  // have made two.
  await uploadVideo(admin.page);
  // Throws if the tray called anything a failure.
  await waitForUploadsToSettle(admin.page);

  expect(lost).toBeGreaterThan(0);
  const tray = admin.page.getByRole("complementary", { name: "Hàng chờ tải lên" });
  await expect(tray.getByText("Thất bại")).toHaveCount(0);
});
