import { expect, test } from "@playwright/test";
import { ObjectId } from "mongodb";
import {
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
 * A script, reviewed, and then the thing made from it.
 *
 * The flow the whole feature exists for: words first, signed off, and only then
 * a cut — which records which script it came from. What is worth driving here
 * rather than unit-testing is the part that only exists in a browser: turning a
 * selection into a character range, and finding the same words highlighted
 * after a reload.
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

test("an approved script opens the shoot instead of locking the card", async ({ browser }) => {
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

  // Nothing may be made from a script the client has not signed off. The menu
  // says so before the attempt rather than after: the row is there, disabled,
  // carrying the reason.
  await creator.page
    .getByRole("button", { name: /^Thao tác với/ })
    .first()
    .click();
  const tooEarly = creator.page.getByRole("menuitem", { name: /^Thêm / });
  await expect(tooEarly).toHaveCount(0);
  await creator.page.keyboard.press("Escape");

  // The script goes through exactly the review a video does.
  expect(await call(creator, `/api/versions/${scriptAssetId}/submit-internal`, {})).toBe(200);
  expect(
    await call(reviewer, `/api/versions/${scriptAssetId}/internal-decision`, {
      decision: "approve",
    }),
  ).toBe(200);
  // Still nothing: internal approval sends it to the client, it does not
  // stand in for their decision.
  await creator.page.reload();
  await creator.page
    .getByRole("button", { name: /^Thao tác với/ })
    .first()
    .click();
  await expect(creator.page.getByRole("menuitem", { name: /^Thêm / })).toHaveCount(0);
  await creator.page.keyboard.press("Escape");

  expect(
    await call(client, `/api/versions/${scriptAssetId}/client-decision`, { decision: "approve" }),
  ).toBe(200);

  const approved = await withDb(async (db) =>
    db.collection("assets").findOne({ _id: new ObjectId(scriptAssetId) }),
  );
  expect(approved?.workflowStatus).toBe("approved");

  // Now the cut. An approved *video* would refuse this; an approved script is
  // the point at which the work it describes can start.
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

  // A card of its own, pointing back at the script — not another version of it.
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

test("the dialog asks which script a cut came from, not whether it is new", async ({ browser }) => {
  const admin = await createActor(browser, "scriptpick");
  const projectId = await createProject(admin.page, "Pick A Script");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  const openDialog = async () => {
    await admin.page.getByRole("button", { name: "Nội dung mới" }).first().click();
    return admin.page.getByRole("dialog");
  };

  // --- While the script is still in draft ---------------------------------
  let dialog = await openDialog();
  await dialog.getByLabel("Tệp", { exact: true }).setInputFiles(FIXTURE);

  // The file has already answered "is this a new thing?" — nothing but a script
  // can start a card, so the question is not put.
  await expect(dialog.getByLabel("This script is")).toBeHidden();

  // And there is nowhere to put it, said here with the reason rather than left
  // to the server to refuse after the bytes have moved.
  await expect(dialog.getByRole("alert")).toContainText(/Chưa có kịch bản nào ở đây được duyệt/);
  await expect(dialog.getByRole("button", { name: "Tải lên" })).toBeDisabled();
  await admin.page.keyboard.press("Escape");

  // --- Once the client has approved it ------------------------------------
  await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    await db
      .collection("assets")
      .updateOne({ _id: video!.currentAssetId }, { $set: { workflowStatus: "approved" } });
  });
  await admin.page.reload();

  dialog = await openDialog();
  await dialog.getByLabel("Tệp", { exact: true }).setInputFiles(FIXTURE);

  // The remaining question is the one that matters, and it is asked in those
  // words: which script is this made from.
  const script = dialog.getByLabel("Làm ra từ kịch bản");
  await expect(script).toBeVisible();
  await script.click();

  // Cards are named after the script that made them, so the row also says what
  // is already on it — two runs at the same script would otherwise be one name
  // twice over.
  // Named, with where its own line has got to. Only scripts are listed, so the
  // kind no longer needs saying.
  const option = admin.page.getByRole("listbox").getByRole("option").first();
  await expect(option).toContainText(/sample-script · v1/);
  await option.click();

  await dialog
    .getByRole("textbox", { name: /Đã thay đổi gì|Ghi chú/ })
    .fill("Bản dựng từ kịch bản đã duyệt");
  await dialog.getByRole("button", { name: "Tải lên" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await waitForUploadsToSettle(admin.page);

  // A card of its own, pointing back at the script, holding its own v1.
  const made = await withDb(async (db) =>
    db.collection("videos").findOne({ scriptVideoId: new ObjectId(videoId) }),
  );
  expect(made).not.toBeNull();
  const cut = await withDb(async (db) =>
    db.collection("assets").findOne({ videoId: made!._id, status: { $ne: "deleted" } }),
  );
  expect(cut!.kind).toBe("video");
  expect(cut!.versionNumber).toBe(1);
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

  // And it is the same dialog, so it puts the same question about the file.
  await expect(dialog.getByRole("alert")).toContainText(/Chưa có kịch bản nào ở đây được duyệt/);
});
