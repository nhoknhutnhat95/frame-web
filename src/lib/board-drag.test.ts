import { describe, expect, it } from "vitest";
import {
  BOARD_DRAG_MIME,
  isBoardDrag,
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

  it("recognises a drag that started on the board", () => {
    expect(isBoardDrag(drag([BOARD_DRAG_MIME, "text/plain"]))).toBe(true);
    expect(isBoardDrag(drag(["Files"]))).toBe(false);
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
