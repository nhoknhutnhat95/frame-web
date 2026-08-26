import { expect, test } from "@playwright/test";
import { createActor, withDb } from "./phase2-helpers";
import { signIn } from "./helpers";

/**
 * Administering the installation.
 *
 * The one role that is not a project role. What it can do — make an account,
 * read the whole audit log — happens outside every project, so the interesting
 * question is not what an administrator sees but what everybody else does not.
 */

/** Flips the flag directly: there is no way in until the first one exists. */
async function makeAdministrator(userId: string): Promise<void> {
  await withDb(async (db) => {
    const { ObjectId } = await import("mongodb");
    await db.collection("user").updateOne(
      {
        $or: [
          { id: userId },
          ...(ObjectId.isValid(userId) ? [{ _id: new ObjectId(userId) }] : []),
        ],
      },
      { $set: { isAdmin: true } },
    );
  });
}

test("administration is closed to everybody who is not one", async ({ browser }) => {
  const person = await createActor(browser, "adminnope");

  // Not a refusal page: somebody who is not an administrator has no business
  // learning that this one is here.
  await person.page.goto("/admin");
  await expect(person.page).toHaveURL(/\/projects$/, { timeout: 20_000 });

  // And the way in is not drawn for them either.
  await expect(person.page.getByRole("link", { name: "Administration" })).toHaveCount(0);

  // The routes underneath refuse it too, which is what actually matters: the
  // missing link is a courtesy, not a control.
  const status = await person.page.evaluate(async () => {
    const response = await fetch("/api/admin/users");
    return response.status;
  });
  expect(status).toBe(403);
});

test("an administrator creates an account that can sign in", async ({ browser }) => {
  const admin = await createActor(browser, "adminyes");
  await makeAdministrator(admin.userId);

  await admin.page.goto("/admin");
  await expect(admin.page.getByTestId("admin-screen")).toBeVisible({ timeout: 20_000 });

  const email = `made-${Date.now()}@local.test`;
  await admin.page.getByRole("button", { name: "New user" }).click();

  const dialog = admin.page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Made By Admin");
  await dialog.getByLabel("Email").fill(email);
  // Three characters, which sign-up would refuse. An administrator handing
  // somebody their first password is a different act from choosing your own.
  await dialog.getByLabel("Password", { exact: true }).fill("111");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });

  await expect(admin.page.getByTestId("admin-user-row").filter({ hasText: email })).toHaveCount(1, {
    timeout: 20_000,
  });

  // The account is real, which is the only thing worth asserting about it.
  const guest = await browser.newContext();
  const page = await guest.newPage();
  await signIn(page, { name: "Made By Admin", email, password: "111" });
  await expect(page).toHaveURL(/\/projects/, { timeout: 20_000 });
  await guest.close();

  // And making it is on the record, in the log only an administrator reads.
  await admin.page.goto("/admin");
  await admin.page.getByRole("button", { name: /^Audit log/ }).click();
  await expect(admin.page.getByTestId("audit-row").filter({ hasText: email })).toHaveCount(1, {
    timeout: 20_000,
  });
});
