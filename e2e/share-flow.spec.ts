import path from "node:path";
import { expect, test } from "@playwright/test";
import { createProject, makeAccount, signUp } from "./helpers";

/**
 * Flow 3 from the spec: create a "Can comment" share link, use it from a signed
 * out browser context, see the guest comment back in the app, then revoke the
 * link and confirm it stops working.
 */

const FIXTURE = path.resolve("src/test/fixtures/sample-5s.mp4");

test("public share link accepts a guest comment and stops working once revoked", async ({
  page,
  browser,
}) => {
  const account = makeAccount("guest");
  await signUp(page, account);

  await createProject(page, "Share Flow");
  await page.getByRole("link", { name: "Share Flow" }).first().click();
  await page.waitForURL(/\/projects\//);

  await page.locator('[data-testid="upload-input"]').setInputFiles(FIXTURE);
  // The card only links out once ffprobe and the poster job have finished.
  await page.waitForSelector('[data-testid="video-card"][data-processing="ready"]', {
    timeout: 120_000,
  });
  await page.locator('a[href*="/videos/"]').first().click();
  await page.waitForURL(/\/videos\//);

  // A public comment from the owner, so the guest has something to read.
  await page.getByLabel("Comment", { exact: true }).click();
  await page.getByLabel("Comment", { exact: true }).fill("Client visible note");
  await page.getByRole("button", { name: /Team only|Public/ }).click();
  await page.getByRole("menuitem", { name: /Public/ }).click();
  await page.getByRole("button", { name: "Send comment" }).click();
  await expect(page.getByText("Client visible note")).toBeVisible({ timeout: 15_000 });

  // A team-only comment that must never reach the share link.
  await page.getByLabel("Comment", { exact: true }).fill("Internal only note");
  await page.getByRole("button", { name: /Team only|Public/ }).click();
  await page.getByRole("menuitem", { name: /Team only/ }).click();
  await page.getByRole("button", { name: "Send comment" }).click();
  await expect(page.getByText("Internal only note")).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").first().click();
  await page.getByRole("option", { name: /Can comment/ }).click();
  await dialog.getByRole("button", { name: "Create link" }).click();

  const shareInput = dialog.locator("input[readonly]");
  await expect(shareInput).toBeVisible({ timeout: 15_000 });
  const shareUrl = await shareInput.inputValue();
  expect(shareUrl).toContain("/review/");

  // Open the link in a context with no session at all.
  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  await guest.goto(shareUrl);

  await expect(guest.getByText("Client visible note")).toBeVisible({ timeout: 20_000 });
  await expect(guest.getByText("Internal only note")).toHaveCount(0);

  await guest.getByLabel("Your name").fill("Client A");
  await guest.getByLabel("Comment", { exact: true }).click();
  await guest.getByLabel("Comment", { exact: true }).fill("Please trim this shot");
  await guest.getByRole("button", { name: "Send comment" }).click();
  await expect(guest.getByText("Please trim this shot")).toBeVisible({ timeout: 15_000 });

  // The guest comment appears for the signed-in owner.
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByText("Please trim this shot")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Client A").first()).toBeVisible();

  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByRole("button", { name: "Revoke this share link" }).first().click();
  await expect(page.getByText("Link revoked")).toBeVisible({ timeout: 15_000 });

  // A revoked link must stop resolving.
  await guest.goto(shareUrl);
  await expect(guest.getByText("This link has been revoked")).toBeVisible({ timeout: 20_000 });
  await expect(guest.getByText("Client visible note")).toHaveCount(0);

  await guestContext.close();
});
