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
        $or: [{ id: userId }, ...(ObjectId.isValid(userId) ? [{ _id: new ObjectId(userId) }] : [])],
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
  await expect(person.page.getByRole("link", { name: "Quản trị" })).toHaveCount(0);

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

  const username = `made-${Date.now().toString(36)}`;
  await admin.page.getByRole("button", { name: "Người dùng mới" }).click();

  const dialog = admin.page.getByRole("dialog");
  await dialog.getByLabel("Họ tên").fill("Made By Admin");
  // Three characters, which sign-up would refuse. An administrator handing
  // somebody their first password is a different act from choosing your own.
  await dialog.getByLabel("Mật khẩu", { exact: true }).fill("111");

  // An address is what this field used to take, and is not a login name. The
  // dialog says what one is, and keeps what was typed.
  await dialog.getByLabel("Tên đăng nhập").fill("made@local.test");
  await dialog.getByRole("button", { name: "Tạo" }).click();
  await expect(dialog.getByText(/^Tên đăng nhập dài 2–30 ký tự/)).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByLabel("Họ tên")).toHaveValue("Made By Admin");

  // Typed with capitals, as a name often is. It is one account either way.
  await dialog.getByLabel("Tên đăng nhập").fill(username.toUpperCase());
  await dialog.getByRole("button", { name: "Tạo" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });

  await expect(admin.page.getByTestId("admin-user-row").filter({ hasText: username })).toHaveCount(
    1,
    {
      timeout: 20_000,
    },
  );

  // The account is real, which is the only thing worth asserting about it.
  const guest = await browser.newContext();
  const page = await guest.newPage();
  await signIn(page, { name: "Made By Admin", username, password: "111" });
  await expect(page).toHaveURL(/\/projects/, { timeout: 20_000 });
  await guest.close();

  // And making it is on the record, in the log only an administrator reads.
  await admin.page.goto("/admin");
  await admin.page.getByRole("button", { name: /^Nhật ký kiểm toán/ }).click();
  await expect(admin.page.getByTestId("audit-row").filter({ hasText: username })).toHaveCount(1, {
    timeout: 20_000,
  });
});

/**
 * The workers, and whether they are running the rules this build has.
 *
 * A worker keeps the code it loaded when it started, so changing a deadline and
 * leaving it running gives a screen that calls a version overdue and a worker
 * that never picks it up — with a heartbeat reading "ok" throughout. Liveness
 * alone shows green through exactly that, which is why the page compares rules
 * and why this test is about the comparison rather than about the tab existing.
 */
test("the worker page says when one is alive and enforcing an old rule", async ({ browser }) => {
  const admin = await createActor(browser, "workerpanel");
  await makeAdministrator(admin.userId);

  await admin.page.goto("/admin");
  await admin.page.getByRole("button", { name: /^Worker/ }).click();

  // Nothing has written a heartbeat into this database, and the page still
  // lists both workers. A table built from what has reported could not.
  const rows = admin.page.getByTestId("worker-row");
  await expect(rows).toHaveCount(2, { timeout: 20_000 });
  await expect(rows.filter({ hasText: "Chưa từng chạy" })).toHaveCount(2);

  // A worker that ran a moment ago, on the deadline this build no longer uses.
  await withDb(async (db) => {
    await db.collection("worker_heartbeats").updateOne(
      { _id: "review-deadline-worker" as never },
      {
        $set: {
          lastRunAt: new Date(),
          lastResult: "ok",
          counters: { scanned: 0, autoApproved: 0, failed: 0 },
          // A day a stage: what a worker started before the three days would
          // be enforcing if it had been built with the single rule.
          rules: { reviewHours: 24 },
          intervalSeconds: 45,
          startedAt: new Date(Date.now() - 3_600_000),
        },
      },
      { upsert: true },
    );
  });

  await expect(
    admin.page.locator('[data-worker="review-deadline-worker"][data-state="running"]'),
  ).toBeVisible({ timeout: 30_000 });

  // Running, reporting "ok", and still the page says what is wrong with it.
  const stale = admin.page.getByTestId("worker-stale-rules");
  await expect(stale).toBeVisible({ timeout: 20_000 });
  await expect(stale).toContainText("luật cũ");
  await expect(stale).toContainText("Hạn mỗi vòng duyệt");
  await expect(stale).toContainText("worker 24");
});

/**
 * Turning a worker off, and being told what that does and does not mean.
 *
 * Pausing is a flag the worker reads, so what it stops is the work rather than
 * the process — and it cannot reload code. Both halves are on the page, because
 * a switch that looked like a restart would be a trap for the one problem this
 * screen was built for.
 */
test("an administrator can stop a worker acting, and is told what that means", async ({
  browser,
}) => {
  const admin = await createActor(browser, "workerpause");
  await makeAdministrator(admin.userId);

  // A worker has to have reported before there is anything to pause.
  await withDb(async (db) => {
    await db.collection("worker_heartbeats").updateOne(
      { _id: "review-deadline-worker" as never },
      {
        $set: {
          lastRunAt: new Date(),
          lastResult: "ok",
          counters: { scanned: 0 },
          rules: { reviewHours: 72 },
          intervalSeconds: 45,
          startedAt: new Date(),
        },
      },
      { upsert: true },
    );
  });

  await admin.page.goto("/admin");
  await admin.page.getByRole("button", { name: /^Worker/ }).click();

  const row = admin.page.locator('[data-worker="review-deadline-worker"]');
  await expect(row).toHaveAttribute("data-paused", "false", { timeout: 20_000 });

  await row.getByTestId("worker-pause").click();

  // Paused, and still running: the two are different facts and the page keeps
  // them apart, because "we turned it off" and "it stopped answering" want
  // different responses.
  await expect(row).toHaveAttribute("data-paused", "true", { timeout: 20_000 });
  await expect(row).toHaveAttribute("data-state", "running");
  await expect(row.getByTestId("worker-paused-note")).toContainText("không có hạn duyệt nào");

  // And the log carries it, because a paused deadline worker is a quiet that
  // wants a name against it.
  await admin.page.getByRole("button", { name: /^Nhật ký kiểm toán/ }).click();
  await expect(
    admin.page.getByTestId("audit-row").filter({ hasText: "Tạm dừng worker" }),
  ).toHaveCount(1, { timeout: 20_000 });

  await admin.page.getByRole("button", { name: /^Worker/ }).click();
  await row.getByTestId("worker-pause").click();
  await expect(row).toHaveAttribute("data-paused", "false", { timeout: 20_000 });
});

test("a deleted account is signed out at once, stays out, and can be given back", async ({
  browser,
}) => {
  const admin = await createActor(browser, "admindel");
  await makeAdministrator(admin.userId);
  // Signed in, and looking at the app when it happens.
  const person = await createActor(browser, "deletedperson");
  await person.page.goto("/projects");
  await expect(person.page).toHaveURL(/\/projects$/, { timeout: 20_000 });

  await admin.page.goto("/admin");
  await expect(admin.page.getByTestId("admin-screen")).toBeVisible({ timeout: 20_000 });
  const row = admin.page.getByTestId("admin-user-row").filter({ hasText: person.account.username });
  await row.getByRole("button", { name: /^Xoá tài khoản/ }).click();
  const dialog = admin.page.getByRole("alertdialog");
  await expect(dialog).toContainText("không đăng nhập được nữa");
  await dialog.getByRole("button", { name: "Xoá tài khoản" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  // Hidden from the list, not erased: the row is still in the database.
  await expect(row).toHaveCount(0);
  const kept = await withDb((db) =>
    db.collection("user").findOne({ username: person.account.username }),
  );
  expect(kept?.deletedAt).toBeTruthy();

  // The session it had is over: the next page asked for is the way in.
  await person.page.goto("/projects");
  await expect(person.page).toHaveURL(/\/sign-in/, { timeout: 20_000 });

  // And the way in is shut, with the words a wrong password gets.
  await person.page.getByLabel("Tên đăng nhập").fill(person.account.username);
  await person.page.getByLabel("Mật khẩu").fill(person.account.password);
  await person.page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(
    person.page.getByText("Tên đăng nhập hoặc mật khẩu không khớp với tài khoản nào."),
  ).toBeVisible({ timeout: 15_000 });
  await expect(person.page).toHaveURL(/\/sign-in/);

  // Given back from the list of the deleted (D158), folded away below the rest.
  await admin.page.getByText(/^Tài khoản đã xoá/).click();
  const deletedRow = admin.page
    .getByTestId("deleted-user-row")
    .filter({ hasText: person.account.username });
  await deletedRow.getByRole("button", { name: /^Khôi phục tài khoản/ }).click();
  const restoreDialog = admin.page.getByRole("alertdialog");
  await expect(restoreDialog).toContainText("mật khẩu cũ");
  await restoreDialog.getByRole("button", { name: "Khôi phục" }).click();
  await expect(restoreDialog).toBeHidden({ timeout: 15_000 });
  await expect(row).toHaveCount(1, { timeout: 15_000 });

  // And the old password lets them in again.
  await person.page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(person.page).toHaveURL(/\/projects/, { timeout: 30_000 });
});
