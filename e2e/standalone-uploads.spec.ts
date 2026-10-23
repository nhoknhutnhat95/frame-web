import { expect, test } from "@playwright/test";
import { ObjectId } from "mongodb";
import {
  cardOfKind,
  createActor,
  createProject,
  withDb,
  FIXTURE,
  FIXTURE_AUDIO,
  FIXTURE_IMAGE,
} from "./phase2-helpers";

/**
 * Uploading without a script.
 *
 * Work used to start from words: a video, a sound or a picture could only be
 * made from a script the client had approved, and anything else picked on an
 * empty board was refused. Now anything goes up as an asset of its own (D141),
 * and the board files what came from no script together rather than giving
 * each card a heading of its own.
 */

test("several files at once each go up as an asset of their own", async ({ browser }) => {
  const admin = await createActor(browser, "standalone");
  const projectId = await createProject(admin.page, "Standalone");
  await admin.page.goto(`/projects/${projectId}`);

  // A batch skips the dialog — it can only ask about one file — and nothing in
  // it is refused for not being a script.
  await admin.page
    .locator('[data-testid="upload-input"]')
    .setInputFiles([FIXTURE, FIXTURE_AUDIO, FIXTURE_IMAGE]);

  await expect(
    admin.page.locator('[data-testid="video-card"][data-processing="ready"]'),
  ).toHaveCount(3, { timeout: 180_000 });
  for (const kind of ["video", "audio", "image"]) {
    await expect(cardOfKind(admin.page, kind), kind).toHaveCount(1);
  }

  // None of them points at a script.
  const linked = await withDb((db) =>
    db.collection("videos").countDocuments({
      projectId: new ObjectId(projectId),
      scriptVideoId: { $ne: null },
    }),
  );
  expect(linked).toBe(0);

  // Not grouped, as the board is unless told otherwise (D151): the three sit
  // under the board's own count, with no heading about scripts.
  await expect(admin.page.getByRole("heading", { name: /^3 nội dung/ })).toBeVisible();
  await expect(admin.page.getByRole("heading", { name: /^Không gắn kịch bản/ })).toHaveCount(0);

  // Grouped by day when asked (D156): made a moment ago, the three are today's,
  // under one heading rather than one each.
  await admin.page.goto(`/projects/${projectId}?groupBy=date`);
  await expect(admin.page.getByRole("heading", { name: /^Hôm nay\s*3$/ })).toBeVisible({
    timeout: 20_000,
  });
  for (const file of ["sample-5s", "sample-audio", "sample-image"]) {
    await expect(
      admin.page.getByRole("heading", { name: new RegExp(`^${file}`) }),
      file,
    ).toHaveCount(0);
  }

  // Grouping by script is gone; a link that still asks for it gets the board
  // as it is unless told otherwise.
  await admin.page.goto(`/projects/${projectId}?groupBy=script`);
  await expect(admin.page.getByRole("heading", { name: /^3 nội dung/ })).toBeVisible({
    timeout: 20_000,
  });
  await expect(admin.page.getByRole("heading", { name: /^Không gắn kịch bản/ })).toHaveCount(0);
});

test("a file the server refuses leaves no card behind", async ({ browser }) => {
  const admin = await createActor(browser, "refusednocard");
  const projectId = await createProject(admin.page, "Refused No Card");
  await admin.page.goto(`/projects/${projectId}`);

  // Through the route the board's queue calls, with what a browser would
  // declare. Naming no card means the upload would start one, so these are
  // refused before that happens — a script used to be the only thing allowed
  // to start a card, which kept any other file from getting as far as making
  // one.
  const statuses = await admin.page.evaluate(async (id) => {
    const post = async (body: Record<string, unknown>) =>
      (
        await fetch("/api/uploads", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId: id, ...body }),
        })
      ).status;
    return {
      unknownKind: await post({ fileName: "notes.zip", mimeType: "application/zip", byteSize: 1 }),
      tooLarge: await post({
        fileName: "huge.mp4",
        mimeType: "video/mp4",
        byteSize: 1024 ** 4 * 64,
      }),
    };
  }, projectId);

  expect(statuses.unknownKind).toBe(422);
  expect(statuses.tooLarge).toBe(413);

  const cards = await withDb((db) =>
    db.collection("videos").countDocuments({ projectId: new ObjectId(projectId) }),
  );
  expect(cards).toBe(0);
});
