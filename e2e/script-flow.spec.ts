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
  await page.locator(`[data-block-index="${blockIndex}"]`).evaluate(
    (element, end) => {
      const node = element.firstChild?.firstChild ?? element.firstChild!;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, end);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    },
    to,
  );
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
  await expect(admin.page.getByRole("slider", { name: "Seek" })).toHaveCount(0);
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
  await admin.page.getByLabel("Comment", { exact: true }).fill("Cắt ngắn cảnh này");
  await admin.page.getByRole("button", { name: "Send comment" }).click();
  await expect(admin.page.getByText("Cắt ngắn cảnh này")).toBeVisible({ timeout: 15_000 });

  // What was stored, in the document's own coordinates. Read from the database
  // rather than the screen: this is what a reviewer opens tomorrow.
  const anchor = await withDb(async (db) => {
    const comment = await db.collection("comments").findOne({ body: "Cắt ngắn cảnh này" });
    return comment?.textAnchor as
      | { blockIndex: number; start: number; end: number; quote: string }
      | undefined;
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
  await expect(admin.page.getByRole("button", { name: /^Show the highlighted text/ })).toBeVisible();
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
  await creator.page.getByRole("button", { name: /^Actions for/ }).first().click();
  const tooEarly = creator.page.getByRole("menuitem", { name: /^Add / });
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
  await creator.page.getByRole("button", { name: /^Actions for/ }).first().click();
  await expect(creator.page.getByRole("menuitem", { name: /^Add / })).toHaveCount(0);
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
  await creator.page.getByRole("button", { name: /^Actions for/ }).first().click();

  // The row names the work rather than a version number: the card has a script
  // and nothing else, so what it wants next is the shoot. "Upload v2" was wrong
  // twice over — the number belongs to whichever line the file joins, and a cut
  // is not a revision of the script it came from.
  const uploadNext = creator.page.getByRole("menuitem", { name: /^Add video/ });
  await expect(uploadNext).toBeVisible();
  await uploadNext.click();

  const dialog = creator.page.getByRole("dialog");
  await dialog.getByLabel("File", { exact: true }).setInputFiles(FIXTURE);
  await dialog.getByLabel("What changed").fill("Bản dựng đầu tiên từ kịch bản");
  await dialog.getByRole("button", { name: "Upload" }).click();
  await waitForUploadsToSettle(creator.page);

  // The cut records which script it came from — the approved one.
  const cut = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return db.collection("assets").findOne({ _id: video!.currentAssetId });
  });
  expect(cut?.kind).toBe("video");
  expect(String(cut?.scriptAssetId)).toBe(scriptAssetId);
});

test("the dialog asks which script a cut came from, not whether it is new", async ({
  browser,
}) => {
  const admin = await createActor(browser, "scriptpick");
  const projectId = await createProject(admin.page, "Pick A Script");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  const openDialog = async () => {
    await admin.page.getByRole("button", { name: "New asset" }).first().click();
    return admin.page.getByRole("dialog");
  };

  // --- While the script is still in draft ---------------------------------
  let dialog = await openDialog();
  await dialog.getByLabel("File", { exact: true }).setInputFiles(FIXTURE);

  // The file has already answered "is this a new thing?" — nothing but a script
  // can start a card, so the question is not put.
  await expect(dialog.getByLabel("This script is")).toBeHidden();

  // And there is nowhere to put it, said here with the reason rather than left
  // to the server to refuse after the bytes have moved.
  await expect(dialog.getByRole("alert")).toContainText(/No script here has been approved/);
  await expect(dialog.getByRole("button", { name: "Upload" })).toBeDisabled();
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
  await dialog.getByLabel("File", { exact: true }).setInputFiles(FIXTURE);

  // The remaining question is the one that matters, and it is asked in those
  // words: which script is this made from.
  const script = dialog.getByLabel("Made from the script");
  await expect(script).toBeVisible();
  await script.click();

  // Cards are named after the script that made them, so the row also says what
  // is already on it — two runs at the same script would otherwise be one name
  // twice over.
  const option = admin.page.getByRole("listbox").getByRole("option").first();
  await expect(option).toContainText("Script v1");
  await option.click();

  await dialog.getByLabel("What changed").fill("Bản dựng từ kịch bản đã duyệt");
  await dialog.getByRole("button", { name: "Upload" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await waitForUploadsToSettle(admin.page);

  // It landed on the script's card as its own v1, not as v2 of the script.
  const rows = await withDb(async (db) =>
    db
      .collection("assets")
      .find({ videoId: new ObjectId(videoId), status: { $ne: "deleted" } })
      .toArray(),
  );
  const cut = rows.find((row) => row.kind === "video");
  expect(cut).toBeDefined();
  expect(cut!.versionNumber).toBe(1);
});

test("closing the dialog leaves nothing behind for the next person", async ({ browser }) => {
  const admin = await createActor(browser, "dialogreset");
  const projectId = await createProject(admin.page, "Dialog Reset");

  await admin.page.goto(`/projects/${projectId}`);
  await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);

  const open = async () => {
    await admin.page.getByRole("button", { name: "New asset" }).first().click();
    return admin.page.getByRole("dialog");
  };

  // Fill it in, then leave by the button that used to reach past the clearing.
  let dialog = await open();
  await dialog.getByLabel("File", { exact: true }).setInputFiles(FIXTURE_SCRIPT);
  await dialog.getByLabel("Title").fill("A title nobody else should see");
  await dialog.getByLabel("Notes (optional)").fill("Notes nobody else should see");
  await dialog.getByLabel("Client review deadline").click();
  await admin.page.getByRole("option", { name: /Urgent/ }).click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  dialog = await open();
  await expect(dialog.getByRole("button", { name: /Choose a file/ })).toBeVisible();
  await expect(dialog.getByLabel("Title")).toHaveValue("");
  await expect(dialog.getByLabel("Notes (optional)")).toHaveValue("");
  // An urgent deadline chosen once must not become the default for everything
  // after it.
  await expect(dialog.getByLabel("Client review deadline")).not.toContainText("Urgent");

  // And the same file can be chosen again: the input element keeps its own
  // value, so a reset that only cleared React state left it unable to fire.
  await dialog.getByLabel("File", { exact: true }).setInputFiles(FIXTURE_SCRIPT);
  await expect(dialog.getByRole("button", { name: /sample-script\.docx/ })).toBeVisible();
});

test("dropping a cut on the board opens the dialog instead of stopping", async ({ browser }) => {
  const admin = await createActor(browser, "dropcut");
  const projectId = await createProject(admin.page, "Drop A Cut");
  await admin.page.goto(`/projects/${projectId}`);

  // A real drag of a real file, because the thing under test is what the
  // dropzone does with one — not what a helper can be told to do instead.
  const transfer = await admin.page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([0, 1, 2, 3])], "IMG_7402.MP4", { type: "video/mp4" }));
    return data;
  });

  const board = admin.page.locator('[data-testid="upload-input"]').locator("..");
  await board.dispatchEvent("dragenter", { dataTransfer: transfer });
  await expect(admin.page.getByText("Drop a file to start")).toBeVisible();

  await board.dispatchEvent("drop", { dataTransfer: transfer });

  // The overlay lets go, and the question the file raises is put in a dialog
  // rather than left as a refusal the person cannot act on.
  await expect(admin.page.getByText("Drop a file to start")).toBeHidden();
  const dialog = admin.page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await expect(dialog.getByRole("button", { name: /IMG_7402\.MP4/ })).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText(/No script here has been approved/);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // A script dragged in reaches the same dialog. The gesture means one thing
  // now: before, a script uploaded itself and everything else asked first.
  const withScript = await admin.page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(
      new File([new Uint8Array([80, 75, 3, 4])], "brief.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    );
    return data;
  });
  await board.dispatchEvent("drop", { dataTransfer: withScript });

  const second = admin.page.getByRole("dialog");
  await expect(second).toBeVisible({ timeout: 10_000 });
  await expect(second.getByLabel("Title")).toHaveValue("brief");
});
