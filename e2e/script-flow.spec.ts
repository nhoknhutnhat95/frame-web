import { expect, test } from "@playwright/test";
import { ObjectId } from "mongodb";
import {
  cardOfKind,
  createActor,
  createProject,
  grantRoles,
  reviewUrl,
  uploadMedia,
  waitForUploadsToSettle,
  withDb,
  FIXTURE,
  FIXTURE_SCRIPT,
} from "./phase2-helpers";

/**
 * A script, reviewed, and the things made from it.
 *
 * Words no longer have to come first (D141): a cut can go up with no script, or
 * be filed under one at any stage of its review, and records which version of
 * the words it came from. What is worth driving here rather than unit-testing
 * is the part that only exists in a browser: turning a selection into a
 * character range, and finding the same words highlighted after a reload.
 */

test.describe.configure({ mode: "serial" });

/** Highlights part of one paragraph, the way dragging across it would. */
async function highlight(page: import("@playwright/test").Page, blockIndex: number, to: number) {
  const block = page.locator(`[data-block-index="${blockIndex}"]`);
  await block.waitFor({ state: "attached", timeout: 30_000 });
  await block.evaluate((element, end) => {
    // The document is rendered from the Word file, so a paragraph is spans
    // inside spans rather than one text node. Walking to the first one is
    // what a real drag lands on anyway.
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode();
    if (!node) throw new Error("no text in that paragraph");

    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, Math.min(end, node.textContent?.length ?? 0));
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }, to);
}

test("a script is read on the page, not downloaded to be read", async ({ browser }) => {
  const admin = await createActor(browser, "scriptread");
  const projectId = await createProject(admin.page, "Script Read");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(projectId, videoId));

  const stage = admin.page.getByTestId("script-stage");
  await expect(stage).toBeVisible({ timeout: 30_000 });
  await expect(stage).toContainText("MÙA HÈ RỰC RỠ");
  await expect(stage).toContainText("BÃI BIỂN");

  // None of the player is there, because none of it applies.
  await expect(admin.page.getByTestId("review-video")).toHaveCount(0);
  await expect(admin.page.getByRole("slider", { name: "Tua" })).toHaveCount(0);
  // And no gear: every row in it belongs to a picture, a timeline or a
  // rendition ladder, so it would open on nothing.
  await expect(admin.page.getByTestId("player-settings")).toHaveCount(0);
});

test("highlighting a line is what a comment on a script points at", async ({ browser }) => {
  const admin = await createActor(browser, "scriptmark");
  const projectId = await createProject(admin.page, "Script Mark");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(projectId, videoId));
  await expect(admin.page.getByTestId("script-stage")).toBeVisible({ timeout: 30_000 });

  await highlight(admin.page, 2, 24);
  await admin.page.getByLabel("Bình luận", { exact: true }).fill("Cắt ngắn cảnh này");
  await admin.page.getByRole("button", { name: "Gửi bình luận" }).click();
  await expect(admin.page.getByText("Cắt ngắn cảnh này")).toBeVisible({ timeout: 15_000 });

  // What was stored, in the document's own coordinates. Read from the database
  // rather than the screen: this is what a reviewer opens tomorrow.
  const anchor = await withDb(async (db) => {
    const comment = await db.collection("comments").findOne({ body: "Cắt ngắn cảnh này" });
    return comment?.textAnchor as
      { blockIndex: number; start: number; end: number; quote: string } | undefined;
  });

  expect(anchor).toBeTruthy();
  expect(anchor!.blockIndex).toBe(2);
  expect(anchor!.start).toBe(0);
  expect(anchor!.end).toBe(24);
  // The quote is the part that lasts. Offsets only mean anything against the
  // exact text they were taken from; this is what the comment can still show
  // when a later draft says something else.
  expect(anchor!.quote).toBe("Mặt trời nhô lên khỏi mặ");

  // The mark survives a reload, drawn from the stored range.
  await admin.page.reload();
  const marked = admin.page.locator('[data-block-index="2"] mark');
  await expect(marked).toHaveCount(1);
  await expect(marked).toHaveText("Mặt trời nhô lên khỏi mặ");

  // And the comment carries the quote so the panel says what it is about.
  const quote = admin.page.getByRole("button", { name: /^Xem đoạn đã bôi/ });
  await expect(quote).toBeVisible();

  // --- Choosing the comment travels to the passage -------------------------
  // A viewport short enough that the document runs off it, so there is
  // somewhere to travel from.
  await admin.page.setViewportSize({ width: 1280, height: 320 });
  const stage = admin.page.getByTestId("script-stage");

  const bottom = await stage.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  expect(bottom).toBeGreaterThan(0);

  await quote.click();

  // It goes back up to the passage rather than leaving the reader to find it.
  // Asserted on the scroll position, not on a screenshot: the animation is the
  // point, so what matters is that the container ends up somewhere else.
  await expect
    .poll(async () => stage.evaluate((element) => element.scrollTop), { timeout: 10_000 })
    .toBeLessThan(bottom);
});

test("a cut can be started from a script at any stage, and names the words", async ({
  browser,
}) => {
  const admin = await createActor(browser, "scriptflow");
  const creator = await createActor(browser, "scriptcreator");
  const reviewer = await createActor(browser, "scriptreviewer");
  const client = await createActor(browser, "scriptclient");
  const projectId = await createProject(admin.page, "Script Flow");
  await grantRoles(projectId, creator.userId, ["content_creator"]);
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await creator.page.goto(`/projects/${projectId}`);
  const videoId = await uploadMedia(creator.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(creator.page);

  const scriptAssetId = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return String(video!.currentAssetId);
  });

  const call = (actor: typeof creator, path: string, body: unknown) =>
    actor.page.evaluate(
      async (input) => {
        const response = await fetch(input.path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input.body),
        });
        return response.status;
      },
      { path, body },
    );

  /** Whether the script's card offers to start something from it, right now. */
  async function expectOffersToStart() {
    await creator.page.goto(`/projects/${projectId}`);
    await creator.page
      .getByRole("button", { name: /^Thao tác với/ })
      .first()
      .click();
    await expect(
      creator.page.getByRole("menuitem", { name: "Tạo nội dung từ cái này" }),
    ).toBeVisible();
    await creator.page.keyboard.press("Escape");
  }

  // A draft is enough. Nothing waits for the words to be signed off any more.
  await expectOffersToStart();

  // The script goes through exactly the review a video does.
  expect(await call(creator, `/api/versions/${scriptAssetId}/submit-internal`, {})).toBe(200);
  expect(
    await call(reviewer, `/api/versions/${scriptAssetId}/internal-decision`, {
      decision: "approve",
    }),
  ).toBe(200);
  // And while the client has it: the script being in review does not hold up
  // what is made from it.
  await expectOffersToStart();

  expect(
    await call(client, `/api/versions/${scriptAssetId}/client-decision`, { decision: "approve" }),
  ).toBe(200);

  const approved = await withDb(async (db) =>
    db.collection("assets").findOne({ _id: new ObjectId(scriptAssetId) }),
  );
  expect(approved?.workflowStatus).toBe("approved");

  // Now the cut. An approved *video* would refuse a new version; making
  // something from an approved script is a different act, and still offered.
  await creator.page.goto(`/projects/${projectId}`);
  await creator.page
    .getByRole("button", { name: /^Thao tác với/ })
    .first()
    .click();

  // The row names the work rather than a version number: the card has a script
  // and nothing else, so what it wants next is the shoot. "Upload v2" was wrong
  // twice over — the number belongs to whichever line the file joins, and a cut
  // is not a revision of the script it came from.
  const uploadNext = creator.page.getByRole("menuitem", { name: "Tạo nội dung từ cái này" });
  await expect(uploadNext).toBeVisible();
  await uploadNext.click();

  // The ordinary upload form, with the script already chosen. Not a version
  // form: there is no previous cut for anything to be a version of, and nothing
  // to answer "what changed" about.
  const dialog = creator.page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toHaveText("Nội dung mới");
  await dialog.getByLabel("Tệp", { exact: true }).setInputFiles(FIXTURE);
  // Already answered, because the upload was started from that script's card.
  await expect(dialog.getByLabel("Làm ra từ kịch bản")).toContainText(/sample-script/);
  await expect(dialog.getByRole("textbox", { name: "Ghi chú (không bắt buộc)" })).toBeVisible();
  await expect(dialog.getByText("Đã thay đổi gì")).toHaveCount(0);
  await dialog.getByRole("textbox", { name: /Ghi chú/ }).fill("Bản dựng đầu tiên từ kịch bản");
  await dialog.getByRole("button", { name: "Tải lên" }).click();
  await waitForUploadsToSettle(creator.page);

  // A card of its own, pointing back at the script — not another version of it
  // — and naming the version of the words that was signed off.
  const { card, cut } = await withDb(async (db) => {
    const made = await db.collection("videos").findOne({ scriptVideoId: new ObjectId(videoId) });
    return {
      card: made,
      cut: made ? await db.collection("assets").findOne({ _id: made.currentAssetId }) : null,
    };
  });
  expect(card).not.toBeNull();
  expect(cut?.kind).toBe("video");
  // Its own v1: nothing precedes it on its own card.
  expect(cut?.versionNumber).toBe(1);
  expect(String(cut?.scriptAssetId)).toBe(scriptAssetId);

  // And the script's card still holds only the script, untouched by the shoot.
  const script = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return db.collection("assets").findOne({ _id: video!.currentAssetId });
  });
  expect(script?.kind).toBe("script");
});

test("the dialog asks which script a cut came from, if any", async ({ browser }) => {
  const admin = await createActor(browser, "scriptpick");
  const projectId = await createProject(admin.page, "Pick A Script");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  const openWith = async (file: string) => {
    await admin.page.getByRole("button", { name: "Nội dung mới" }).first().click();
    const opened = admin.page.getByRole("dialog");
    await opened.getByLabel("Tệp", { exact: true }).setInputFiles(file);
    return opened;
  };
  const unscripted = () =>
    withDb((db) =>
      db.collection("videos").countDocuments({
        projectId: new ObjectId(projectId),
        scriptVideoId: null,
        _id: { $ne: new ObjectId(videoId) },
      }),
    );

  let dialog = await openWith(FIXTURE);

  // The file has already answered "is this a new thing?", so the question is
  // not put. What is left is which script it came from — and the script here
  // is still a draft, which no longer matters.
  await expect(dialog.getByLabel("This script is")).toBeHidden();
  let script = dialog.getByLabel("Làm ra từ kịch bản");
  await expect(script).toBeVisible();
  // Not required, and not answered for the person: it starts at none, and
  // none is an answer the dialog takes, with a script right there to pick.
  await expect(dialog.getByText("Làm ra từ kịch bản (không bắt buộc)")).toBeVisible();
  await expect(script).toContainText("Không gắn kịch bản");
  await dialog.getByRole("button", { name: "Tải lên" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await waitForUploadsToSettle(admin.page);
  await expect.poll(unscripted, { timeout: 30_000 }).toBe(1);

  // And again, this time naming the script.
  dialog = await openWith(FIXTURE);
  script = dialog.getByLabel("Làm ra từ kịch bản");
  await script.click();

  // "None" leads, then the scripts. Cards are named after the file that made
  // them, so each row also says how far its line has got and where its review
  // stands — a draft can be picked now as well as an approved script.
  const options = admin.page.getByRole("listbox").getByRole("option");
  await expect(options.first()).toHaveText("Không gắn kịch bản");
  const option = options.filter({ hasNotText: "Không gắn kịch bản" }).first();
  await expect(option).toContainText(/sample-script · v1 · Nháp/);
  await option.click();

  await dialog
    .getByRole("textbox", { name: /Đã thay đổi gì|Ghi chú/ })
    .fill("Bản dựng từ bản nháp kịch bản");
  await dialog.getByRole("button", { name: "Tải lên" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await waitForUploadsToSettle(admin.page);

  // A card of its own, pointing back at the script, holding its own v1 — and
  // naming the draft it was made from, since no version of the words had been
  // approved.
  const made = await withDb(async (db) =>
    db.collection("videos").findOne({ scriptVideoId: new ObjectId(videoId) }),
  );
  expect(made).not.toBeNull();
  const { cut, draft } = await withDb(async (db) => {
    const script = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return {
      cut: await db
        .collection("assets")
        .findOne({ videoId: made!._id, status: { $ne: "deleted" } }),
      draft: await db.collection("assets").findOne({ _id: script!.currentAssetId }),
    };
  });
  expect(cut!.kind).toBe("video");
  expect(cut!.versionNumber).toBe(1);
  expect(draft!.workflowStatus).toBe("draft");
  expect(String(cut!.scriptAssetId)).toBe(String(draft!._id));
  // The first cut is still on its own.
  expect(await unscripted()).toBe(1);
});

test("closing the dialog leaves nothing behind for the next person", async ({ browser }) => {
  const admin = await createActor(browser, "dialogreset");
  const projectId = await createProject(admin.page, "Dialog Reset");

  await admin.page.goto(`/projects/${projectId}`);
  await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  const open = async () => {
    await admin.page.getByRole("button", { name: "Nội dung mới" }).first().click();
    return admin.page.getByRole("dialog");
  };

  // Fill it in, then leave by the button that used to reach past the clearing.
  let dialog = await open();
  await dialog.getByLabel("Tệp", { exact: true }).setInputFiles(FIXTURE_SCRIPT);
  await dialog.getByLabel("Tiêu đề").fill("A title nobody else should see");
  await dialog.getByLabel("Ghi chú (không bắt buộc)").fill("Notes nobody else should see");
  await dialog.getByLabel("Hạn duyệt").click();
  await admin.page.getByRole("option", { name: /Gấp/ }).click();
  await dialog.getByRole("button", { name: "Huỷ" }).click();
  await expect(dialog).toBeHidden();

  dialog = await open();
  await expect(dialog.getByRole("button", { name: /Chọn một tệp/ })).toBeVisible();
  await expect(dialog.getByLabel("Tiêu đề")).toHaveValue("");
  await expect(dialog.getByLabel("Ghi chú (không bắt buộc)")).toHaveValue("");
  // An urgent deadline chosen once must not become the default for everything
  // after it.
  await expect(dialog.getByLabel("Hạn duyệt")).not.toContainText("Gấp");

  // And the same file can be chosen again: the input element keeps its own
  // value, so a reset that only cleared React state left it unable to fire.
  await dialog.getByLabel("Tệp", { exact: true }).setInputFiles(FIXTURE_SCRIPT);
  await expect(dialog.getByRole("button", { name: /sample-script\.docx/ })).toBeVisible();
});

test("upload asset from the board menu asks in a dialog, not in the queue", async ({ browser }) => {
  const admin = await createActor(browser, "boardmenu");
  const projectId = await createProject(admin.page, "Board Menu");
  await admin.page.goto(`/projects/${projectId}`);

  // The path a person actually walks: right-click the board, choose the item,
  // pick a file. It used to hand the file straight to the upload queue, which
  // refused anything but a script and left them with a toast and no next step.
  const [chooser] = await Promise.all([
    admin.page.waitForEvent("filechooser"),
    (async () => {
      await admin.page.getByText("Chưa có gì ở đây").click({ button: "right" });
      await admin.page.getByRole("menuitem", { name: "Tải nội dung lên" }).click();
    })(),
  ]);
  await chooser.setFiles(FIXTURE);

  const dialog = admin.page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByRole("button", { name: /sample-5s\.mp4/ })).toBeVisible();

  // And it is the same dialog. There is no script on this board, so there is
  // nothing to ask about one and nothing in the way: it goes up as an asset of
  // its own.
  await expect(dialog.getByLabel("Làm ra từ kịch bản")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Tải lên" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await waitForUploadsToSettle(admin.page);
  await expect(cardOfKind(admin.page, "video")).toHaveCount(1, { timeout: 60_000 });
  const linked = await withDb((db) =>
    db.collection("videos").countDocuments({
      projectId: new ObjectId(projectId),
      scriptVideoId: { $ne: null },
    }),
  );
  expect(linked).toBe(0);
});
