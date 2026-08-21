import { describe, expect, it } from "vitest";
import {
  BOARD_DRAG_MIME,
  isBoardDrag,
  isFileDrag,
  isUploadSource,
  readBoardDrag,
} from "@/lib/board-drag";

/**
 * Telling one drag from another.
 *
 * Two kinds of drag land on the same page and mean opposite things: files from
 * the desktop are an upload, a card from the board is a move. Getting this
 * wrong is what made dragging a card report "1 file skipped" — Chrome hands a
 * dragged thumbnail over as an image file, and nothing distinguished that from
 * someone dropping a picture on the page.
 */

const drag = (types: string[]) => ({ dataTransfer: { types } });

describe("telling drags apart", () => {
  it("recognises files arriving from outside", () => {
    expect(isFileDrag(drag(["Files"]))).toBe(true);
    expect(isFileDrag(drag(["text/uri-list", "text/html"]))).toBe(false);
  });

  it("recognises a drag that started on the board", () => {
    expect(isBoardDrag(drag([BOARD_DRAG_MIME, "text/plain"]))).toBe(true);
    expect(isBoardDrag(drag(["Files"]))).toBe(false);
  });

  it("does not mistake a dragged thumbnail for an upload", () => {
    // What the browser produces when a card is dragged: a link and some HTML,
    // and never our own type unless the card wrote it.
    expect(isUploadSource(drag(["text/uri-list", "text/html"]))).toBe(false);
    expect(isUploadSource(drag([BOARD_DRAG_MIME, "text/plain"]))).toBe(false);
  });

  it("still treats a real file drop as an upload", () => {
    expect(isUploadSource(drag(["Files"]))).toBe(true);
  });

  it("treats the file picker as an upload even though it has no drag data", () => {
    // A change event from <input type="file"> carries no dataTransfer at all.
    // Reading this as "no files" would silently break choosing a file.
    expect(isUploadSource({ target: { files: [] } })).toBe(true);
    expect(isUploadSource({})).toBe(true);
  });
});

describe("the drag payload", () => {
  const transfer = (raw: string | null) =>
    ({ getData: (type: string) => (type === BOARD_DRAG_MIME ? (raw ?? "") : "") }) as DataTransfer;

  it("reads back what was written", () => {
    const payload = {
      videoIds: ["a", "b"],
      folderIds: ["c"],
      label: "3 items",
      fromFolderId: "parent",
    };
    expect(readBoardDrag(transfer(JSON.stringify(payload)))).toEqual(payload);
  });

  it("returns nothing for a drag from somewhere else", () => {
    expect(readBoardDrag(transfer(null))).toBeNull();
    expect(readBoardDrag(transfer("not json"))).toBeNull();
    expect(readBoardDrag(null)).toBeNull();
  });

  it("refuses a payload that is the right shape but the wrong contents", () => {
    // Anything can put a string under our MIME type; only ours parses.
    expect(readBoardDrag(transfer(JSON.stringify({ videoIds: "all" })))).toBeNull();
    expect(readBoardDrag(transfer(JSON.stringify(["a", "b"])))).toBeNull();
  });

  it("drops ids that are not strings rather than passing them on", () => {
    const parsed = readBoardDrag(
      transfer(JSON.stringify({ videoIds: ["a", 7, null], folderIds: [], label: 12 })),
    );
    expect(parsed).toEqual({
      videoIds: ["a"],
      folderIds: [],
      label: "items",
      fromFolderId: null,
    });
  });
});
