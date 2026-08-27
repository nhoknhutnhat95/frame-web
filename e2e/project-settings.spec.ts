import { expect, test } from "@playwright/test";
import {
  cardOfKind,
  createActor,
  createProject,
  grantRoles,
  uploadVideo,
  waitForUploadsToSettle,
  withDb,
} from "./phase2-helpers";

/**
 * The things a project admin does to a project, driven through the screens.
 *
 * These routes have always been enforced correctly — `permission-matrix.spec.ts`
 * proves who may call them. What nothing asked was whether pressing the button
 * works, and five of them had no test at all: renaming a tag, archiving one,
 * changing somebody's roles, and archiving or deleting the project itself.
 *
 * Deleting a project is the most destructive act in the application and was the
 * least covered of them.
 */

test.describe.configure({ mode: "serial" });

/** Flips the installation-admin flag, which is the only way into /admin. */
async function makeAdministrator(userId: string): Promise<void> {
  await withDb(async (db) => {
    const { ObjectId } = await import("mongodb");
    await db.collection("user").updateOne(
      {
        $or: [{ id: userId }, ...(ObjectId.isValid(userId) ? [{ _id: new ObjectId(userId) }] : [])],
      },
      { $set: { isAdmin: true } },
    );
  });
}

/** Opens a project's settings, which is admin-only and therefore the way in. */
async function openSettings(page: import("@playwright/test").Page, projectId: string) {
  await page.goto(`/projects/${projectId}`);
  await page.getByRole("tab", { name: /^Settings/ }).click();
  await expect(page.getByRole("heading", { name: "Tags" })).toBeVisible({ timeout: 20_000 });
}

test("a tag is made, renamed, recoloured and finally archived", async ({ browser }) => {
  const admin = await createActor(browser, "tagedit");
  const projectId = await createProject(admin.page, "Tag Editing");

  await openSettings(admin.page, projectId);

  await admin.page.getByLabel("New tag").fill("Hero cut");
  await admin.page.getByRole("button", { name: "Add" }).click();
  await expect(admin.page.getByText("Hero cut")).toBeVisible({ timeout: 20_000 });

  // Renaming is the whole point of this: before it, a tag named wrongly could
  // only be archived and made again, losing it from every video it was on.
  await admin.page.getByRole("button", { name: "Rename the tag Hero cut" }).click();
  await admin.page.getByLabel("Name for the tag Hero cut").fill("Hero cut v2");

  await admin.page.getByLabel("Colour for the tag Hero cut").click();
  await admin.page.getByRole("option", { name: "amber" }).click();

  await admin.page.getByRole("button", { name: "Save the tag Hero cut" }).click();
  await expect(admin.page.getByText("Hero cut v2")).toBeVisible({ timeout: 20_000 });

  // The colour went with it, which a name alone would not have proved.
  const colour = await withDb(async (db) => {
    const tag = await db.collection("tags").findOne({ name: "Hero cut v2" });
    return tag?.color as string | undefined;
  });
  expect(colour).toBe("amber");

  // And archiving still works, now that it is no longer the only thing on offer.
  await admin.page.getByRole("button", { name: "Archive the tag Hero cut v2" }).click();
  await expect(admin.page.getByText("Hero cut v2")).toHaveCount(0, { timeout: 20_000 });
});

test("an admin changes somebody's roles, and the change reaches them", async ({ browser }) => {
  const admin = await createActor(browser, "roleedit");
  const member = await createActor(browser, "rolemember");
  const projectId = await createProject(admin.page, "Role Editing");
  await grantRoles(projectId, member.userId, ["viewer"]);

  // A viewer is offered nothing to create with.
  await member.page.goto(`/projects/${projectId}`);
  await expect(member.page.getByRole("tab", { name: /Assets/ })).toBeVisible({ timeout: 20_000 });
  await expect(member.page.getByRole("button", { name: "New asset", exact: true })).toHaveCount(0);

  await admin.page.goto(`/projects/${projectId}`);
  await admin.page.getByRole("tab", { name: /^Members/ }).click();
  await admin.page.getByRole("button", { name: `Actions for ${member.account.name}` }).click();
  await admin.page.getByRole("menuitem", { name: "Change roles" }).click();

  const dialog = admin.page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByText("Content creator", { exact: true }).click();
  await dialog.getByRole("button", { name: "Save roles" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });

  // The dialog says the change takes effect immediately, including on open
  // sessions — so the person on the other browser is where that is proved.
  await member.page.reload();
  await expect(
    member.page.getByRole("button", { name: "New asset", exact: true }).first()
  ).toBeVisible({ timeout: 20_000 });
});

test("a project is archived from its own settings, and restored", async ({ browser }) => {
  const admin = await createActor(browser, "projarchive");
  const projectId = await createProject(admin.page, "Archive Me");

  await openSettings(admin.page, projectId);
  await admin.page.getByRole("button", { name: "Archive project" }).click();
  await expect(admin.page.getByRole("button", { name: "Restore project" })).toBeVisible({
    timeout: 20_000,
  });

  // Out of the active list, not gone from the database.
  await admin.page.goto("/projects");
  await expect(admin.page.getByRole("link", { name: /Archive Me/ })).toHaveCount(0, {
    timeout: 20_000,
  });
  expect(
    await withDb(async (db) => {
      const project = await db.collection("projects").findOne({ name: "Archive Me" });
      return project?.status as string | undefined;
    }),
  ).toBe("archived");

  await openSettings(admin.page, projectId);
  await admin.page.getByRole("button", { name: "Restore project" }).click();
  await expect(admin.page.getByRole("button", { name: "Archive project" })).toBeVisible({
    timeout: 20_000,
  });
});

test("deleting a project asks for its name, and then really removes it", async ({ browser }) => {
  const admin = await createActor(browser, "projdelete");
  const projectId = await createProject(admin.page, "Delete Me");

  await openSettings(admin.page, projectId);
  await admin.page.getByRole("button", { name: "Delete project", exact: true }).click();

  const dialog = admin.page.getByRole("alertdialog");
  await expect(dialog).toBeVisible({ timeout: 20_000 });

  // The confirmation is refused until the name is typed, because this takes the
  // files off the disk and there is nothing behind it.
  const confirm = dialog.getByRole("button", { name: "Delete project" });
  await expect(confirm).toBeDisabled();

  await dialog.getByLabel(/Type .* to confirm/).fill("Delete Me");
  await expect(confirm).toBeEnabled();
  await confirm.click();

  // It leaves rather than refreshing onto a page with nothing behind it.
  await expect(admin.page).toHaveURL(/\/projects$/, { timeout: 20_000 });
  await expect(admin.page.getByRole("link", { name: /Delete Me/ })).toHaveCount(0);

  expect(
    await withDb(async (db) => db.collection("projects").countDocuments({ name: "Delete Me" })),
  ).toBe(0);
});

test("somebody who is not an admin is offered none of it", async ({ browser }) => {
  const admin = await createActor(browser, "projplain");
  const creator = await createActor(browser, "projplaincreator");
  const projectId = await createProject(admin.page, "No Settings Here");
  await grantRoles(projectId, creator.userId, ["content_creator"]);

  await creator.page.goto(`/projects/${projectId}`);
  await expect(creator.page.getByRole("tab", { name: /Assets/ })).toBeVisible({ timeout: 20_000 });

  // Not the tab, and so not the archive or the delete inside it.
  await expect(creator.page.getByRole("tab", { name: /^Settings/ })).toHaveCount(0);
  await expect(creator.page.getByRole("tab", { name: /^Members/ })).toHaveCount(0);

  // And the routes refuse them, which is the part that actually holds.
  const statuses = await creator.page.evaluate(async (id) => {
    const archive = await fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "archived" }),
    });
    const remove = await fetch(`/api/projects/${id}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    return { archive: archive.status, remove: remove.status };
  }, projectId);

  expect(statuses).toEqual({ archive: 403, remove: 403 });
});

test("an asset is tagged as it is made, and from its own menu afterwards", async ({ browser }) => {
  const admin = await createActor(browser, "tagasset");
  const projectId = await createProject(admin.page, "Tagging Assets");

  // Two tags to choose between, so picking one proves a choice was made.
  await openSettings(admin.page, projectId);
  for (const name of ["Hero", "Teaser"]) {
    await admin.page.getByLabel("New tag").fill(name);
    await admin.page.getByRole("button", { name: "Add" }).click();
    await expect(admin.page.getByText(name, { exact: true })).toBeVisible({ timeout: 20_000 });
  }

  // --- Tagged on the way in ------------------------------------------------
  await admin.page.goto(`/projects/${projectId}`);
  await admin.page.getByRole("button", { name: "New asset", exact: true }).first().click();

  const dialog = admin.page.getByRole("dialog");
  await dialog.getByLabel("File", { exact: true }).setInputFiles("src/test/fixtures/sample-script.docx");
  await dialog.getByRole("button", { name: "Hero", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Hero", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await dialog.getByRole("button", { name: "Upload" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await waitForUploadsToSettle(admin.page);
  await admin.page.reload();

  // The card arrives already filed, rather than appearing bare and moving
  // under the reader a moment later.
  const scriptId = await cardOfKind(admin.page, "script").getAttribute("data-video-id");
  const filed = await withDb(async (db) => {
    const { ObjectId } = await import("mongodb");
    const video = await db
      .collection("videos")
      .findOne({ _id: ObjectId.createFromHexString(scriptId!) });
    const tags = await db.collection("tags").find({ _id: { $in: video!.tagIds } }).toArray();
    return tags.map((tag) => tag.name as string);
  });
  expect(filed).toEqual(["Hero"]);

  // --- And changed from the card's own menu --------------------------------
  await cardOfKind(admin.page, "script").click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Tags" }).click();

  // The one it already carries reads as on, which is what makes the row a
  // toggle rather than a list of things to add.
  const hero = admin.page.getByRole("menuitem", { name: "Hero" });
  await expect(hero).toBeVisible({ timeout: 20_000 });
  await admin.page.getByRole("menuitem", { name: "Teaser" }).click();
  // The menu stays open, so a second tag does not mean a second trip.
  await hero.click();
  await admin.page.keyboard.press("Escape");

  await expect
    .poll(
      async () =>
        withDb(async (db) => {
          const { ObjectId } = await import("mongodb");
          const video = await db
            .collection("videos")
            .findOne({ _id: ObjectId.createFromHexString(scriptId!) });
          const tags = await db
            .collection("tags")
            .find({ _id: { $in: video!.tagIds } })
            .toArray();
          return tags.map((tag) => tag.name as string).sort();
        }),
      { timeout: 20_000 },
    )
    .toEqual(["Teaser"]);
});

test("the log says which tag went on, and a viewer may put one there", async ({ browser }) => {
  const admin = await createActor(browser, "taglog");
  const looker = await createActor(browser, "taglooker");
  const projectId = await createProject(admin.page, "Tag Logging");
  await grantRoles(projectId, looker.userId, ["viewer"]);

  await openSettings(admin.page, projectId);
  await admin.page.getByLabel("New tag").fill("Hero");
  await admin.page.getByRole("button", { name: "Add" }).click();
  await expect(admin.page.getByText("Hero", { exact: true })).toBeVisible({ timeout: 20_000 });

  await admin.page.goto(`/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  // A viewer is read-only about content, and deliberately not about filing:
  // somebody who cannot file what they are reading cannot find it again.
  await looker.page.goto(`/projects/${projectId}`);
  await cardOfKind(looker.page, "script").click({ button: "right" });
  await looker.page.getByRole("menuitem", { name: "Tags" }).click();
  await looker.page.getByRole("menuitem", { name: "Hero" }).click();
  await looker.page.keyboard.press("Escape");

  // --- and the log says what happened, not that something happened ---------
  await admin.page.goto(`/projects/${projectId}?tab=activity`);
  await expect(admin.page.getByText(/Tagged .* Hero/).first()).toBeVisible({ timeout: 20_000 });

  // Taking it off says so too, rather than being a second identical line.
  await looker.page.reload();
  await cardOfKind(looker.page, "script").click({ button: "right" });
  await looker.page.getByRole("menuitem", { name: "Tags" }).click();
  await looker.page.getByRole("menuitem", { name: "Hero" }).click();
  await looker.page.keyboard.press("Escape");

  await admin.page.goto(`/projects/${projectId}?tab=activity`);
  await expect(admin.page.getByText(/Took Hero off/).first()).toBeVisible({ timeout: 20_000 });
});

test("a tag can be made from the form that files something under it", async ({ browser }) => {
  const admin = await createActor(browser, "tagmake");
  const projectId = await createProject(admin.page, "Making Tags Inline");

  // No tags at all: the point is that the first one can be made here.
  await admin.page.goto(`/projects/${projectId}`);
  await admin.page.getByRole("button", { name: "New asset", exact: true }).first().click();

  const dialog = admin.page.getByRole("dialog");
  await dialog
    .getByLabel("File", { exact: true })
    .setInputFiles("src/test/fixtures/sample-script.docx");
  await dialog.getByRole("button", { name: "New tag" }).click();
  await dialog.getByLabel("Name for the new tag").fill("Made here");
  await dialog.getByRole("button", { name: "Create" }).click();

  // Made in order to be used, so it is already on.
  const chip = dialog.getByRole("button", { name: "Made here", exact: true });
  await expect(chip).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });

  await dialog.getByRole("button", { name: "Upload" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await waitForUploadsToSettle(admin.page);
  await admin.page.reload();

  const scriptId = await cardOfKind(admin.page, "script").getAttribute("data-video-id");
  const filed = await withDb(async (db) => {
    const { ObjectId } = await import("mongodb");
    const video = await db
      .collection("videos")
      .findOne({ _id: ObjectId.createFromHexString(scriptId!) });
    const tags = await db.collection("tags").find({ _id: { $in: video!.tagIds } }).toArray();
    return tags.map((tag) => tag.name as string);
  });
  expect(filed).toEqual(["Made here"]);

  // And the card's own menu can make one too, for the same reason.
  await cardOfKind(admin.page, "script").click({ button: "right" });
  await admin.page.getByRole("menuitem", { name: "Tags" }).click();
  await admin.page.getByRole("menuitem", { name: "New tag…" }).click();

  const madeDialog = admin.page.getByRole("dialog");
  await madeDialog.getByLabel("Name for the new tag").fill("From the menu");
  await madeDialog.getByRole("button", { name: "Create" }).click();
  await expect(madeDialog).toBeHidden({ timeout: 20_000 });

  await expect
    .poll(
      async () =>
        withDb(async (db) => {
          const { ObjectId } = await import("mongodb");
          const video = await db
            .collection("videos")
            .findOne({ _id: ObjectId.createFromHexString(scriptId!) });
          const tags = await db
            .collection("tags")
            .find({ _id: { $in: video!.tagIds } })
            .toArray();
          return tags.map((tag) => tag.name as string).sort();
        }),
      { timeout: 20_000 },
    )
    .toEqual(["From the menu", "Made here"]);
});

test("the log names the person and both sides of what changed", async ({ browser }) => {
  const admin = await createActor(browser, "logdetail");
  const member = await createActor(browser, "logmember");
  const projectId = await createProject(admin.page, "Legible Logging");
  await grantRoles(projectId, member.userId, ["viewer"]);

  // --- a role change, which used to read "Changed a member's roles to ..." --
  await admin.page.goto(`/projects/${projectId}`);
  await admin.page.getByRole("tab", { name: /^Members/ }).click();
  await admin.page.getByRole("button", { name: `Actions for ${member.account.name}` }).click();
  await admin.page.getByRole("menuitem", { name: "Change roles" }).click();

  const dialog = admin.page.getByRole("dialog");
  await dialog.getByText("Content creator", { exact: true }).click();
  await dialog.getByRole("button", { name: "Save roles" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });

  // --- a tag renamed and recoloured, which used to read "Renamed a tag to" --
  await openSettings(admin.page, projectId);
  await admin.page.getByLabel("New tag").fill("Hero");
  await admin.page.getByRole("button", { name: "Add" }).click();
  await expect(admin.page.getByText("Hero", { exact: true })).toBeVisible({ timeout: 20_000 });

  await admin.page.getByRole("button", { name: "Rename the tag Hero" }).click();
  await admin.page.getByLabel("Name for the tag Hero").fill("Hero cut");
  await admin.page.getByLabel("Colour for the tag Hero").click();
  await admin.page.getByRole("option", { name: "amber" }).click();
  await admin.page.getByRole("button", { name: "Save the tag Hero" }).click();
  await expect(admin.page.getByText("Hero cut")).toBeVisible({ timeout: 20_000 });

  await admin.page.goto(`/projects/${projectId}?tab=activity`);

  // The person by name, and both sides of the change. None of this can be
  // recovered later: the log keeps the sentence and nothing else.
  // The roles dialog adds rather than replaces, so the new set still has Viewer
  // in it — which is exactly why the line has to name both sides.
  await expect(
    admin.page
      .getByText(new RegExp(`Changed ${member.account.name} from Viewer to .*Content creator`))
      .first(),
  ).toBeVisible({ timeout: 20_000 });

  await expect(
    admin.page.getByText('Renamed the tag "Hero" to "Hero cut" and recoloured it amber').first(),
  ).toBeVisible({ timeout: 20_000 });

  // --- and removing somebody says who left ---------------------------------
  await admin.page.goto(`/projects/${projectId}`);
  await admin.page.getByRole("tab", { name: /^Members/ }).click();
  await admin.page.getByRole("button", { name: `Actions for ${member.account.name}` }).click();
  await admin.page.getByRole("menuitem", { name: /^Remove/ }).click();
  const confirm = admin.page.getByRole("alertdialog");
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.getByRole("button", { name: /Remove/ }).click();
  }

  await admin.page.goto(`/projects/${projectId}?tab=activity`);
  await expect(
    admin.page.getByText(`Removed ${member.account.name} from "Legible Logging"`).first(),
  ).toBeVisible({ timeout: 20_000 });
});

test("a project's whole life reaches the audit log", async ({ browser }) => {
  const admin = await createActor(browser, "auditlife");
  await makeAdministrator(admin.userId);

  const projectId = await createProject(admin.page, "Audited Project");

  // Renamed, archived, restored — each a different line, not three "Updated".
  await openSettings(admin.page, projectId);
  await admin.page.getByRole("button", { name: "Archive project" }).click();
  await expect(admin.page.getByRole("button", { name: "Restore project" })).toBeVisible({
    timeout: 20_000,
  });
  await admin.page.getByRole("button", { name: "Restore project" }).click();
  await expect(admin.page.getByRole("button", { name: "Archive project" })).toBeVisible({
    timeout: 20_000,
  });

  // And deleted, which had no line at all — not even a name in the vocabulary.
  await admin.page.getByRole("button", { name: "Delete project", exact: true }).click();
  const dialog = admin.page.getByRole("alertdialog");
  await dialog.getByLabel(/Type .* to confirm/).fill("Audited Project");
  await dialog.getByRole("button", { name: "Delete project" }).click();
  await expect(admin.page).toHaveURL(/\/projects$/, { timeout: 20_000 });

  await admin.page.goto("/admin");
  await admin.page.getByRole("button", { name: /^Audit log/ }).click();

  const rows = admin.page.getByTestId("audit-row");
  for (const line of [
    'Created the project "Audited Project"',
    'Archived the project "Audited Project"',
    'Restored the project "Audited Project"',
    // The count is taken before the cascade, because afterwards there is
    // nothing left to count.
    'Deleted the project "Audited Project" and its 0 assets',
  ]) {
    await expect(rows.filter({ hasText: line })).toHaveCount(1, { timeout: 20_000 });
  }
});

test("sharing an asset by link, and taking it back, are both on the record", async ({
  browser,
}) => {
  const admin = await createActor(browser, "auditshare");
  await makeAdministrator(admin.userId);
  const projectId = await createProject(admin.page, "Audited Sharing");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  await admin.page.goto(`/projects/${projectId}/videos/${videoId}`);
  await admin.page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = admin.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Create link" }).click();

  const revoke = dialog.getByRole("button", { name: "Revoke this share link" });
  await expect(revoke.first()).toBeVisible({ timeout: 20_000 });
  await revoke.first().click();
  // Waited for rather than assumed: navigating away the instant the button is
  // pressed aborts the request that was supposed to be logged.
  await expect(revoke).toHaveCount(0, { timeout: 20_000 });

  await admin.page.goto("/admin");
  await admin.page.getByRole("button", { name: /^Audit log/ }).click();

  const rows = admin.page.getByTestId("audit-row");
  // A link works for whoever holds it, account or not — the one act here that
  // reaches outside the system entirely, and it had no line at all.
  await expect(rows.filter({ hasText: "Shared" }).first()).toBeVisible({ timeout: 20_000 });
  await expect(rows.filter({ hasText: "Revoked the share link" }).first()).toBeVisible({
    timeout: 20_000,
  });
});
