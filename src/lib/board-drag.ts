/**
 * The drag protocol for the project board.
 *
 * Only one kind of drag lands here: a card or a folder being moved. Files
 * dropped from outside used to arrive on the same page and had to be told apart
 * during `dragover`, where the payload is unreadable and only the list of types
 * is exposed. The board no longer accepts them, so the telling-apart went with
 * them; the custom MIME type stays, because a browser will start its own drag
 * from an image or a link inside a card and this is what marks ours.
 */

export const BOARD_DRAG_MIME = "application/x-frame-board-items";

export interface BoardDragPayload {
  videoIds: string[];
  folderIds: string[];
  /** What a confirmation calls this, e.g. a title or `3 items`. */
  label: string;
  /** Where the drag started, so a drop in the same place can be ignored. */
  fromFolderId: string | null;
}

/** Anything that might carry a drag payload, including events that do not. */
type MaybeDrag = { dataTransfer?: { types?: readonly string[] | DOMStringList } | null };

function typesOf(event: MaybeDrag): string[] {
  const types = event.dataTransfer?.types;
  return types ? Array.from(types) : [];
}

/** True for a drag that started on this board. */
export function isBoardDrag(event: MaybeDrag): boolean {
  return typesOf(event).includes(BOARD_DRAG_MIME);
}

export function writeBoardDrag(dataTransfer: DataTransfer, payload: BoardDragPayload): void {
  dataTransfer.setData(BOARD_DRAG_MIME, JSON.stringify(payload));
  // A plain-text fallback keeps the drag legible if it leaves the page, and
  // stops the browser substituting a payload of its own.
  dataTransfer.setData("text/plain", payload.label);
  dataTransfer.effectAllowed = "move";
}

/** Reads the payload. Only possible on `drop`, never during `dragover`. */
export function readBoardDrag(dataTransfer: DataTransfer | null): BoardDragPayload | null {
  const raw = dataTransfer?.getData(BOARD_DRAG_MIME);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const value = parsed as Partial<BoardDragPayload>;
    if (!Array.isArray(value.videoIds) || !Array.isArray(value.folderIds)) return null;
    return {
      videoIds: value.videoIds.filter((id): id is string => typeof id === "string"),
      folderIds: value.folderIds.filter((id): id is string => typeof id === "string"),
      label: typeof value.label === "string" ? value.label : "items",
      fromFolderId: typeof value.fromFolderId === "string" ? value.fromFolderId : null,
    };
  } catch {
    // Another page's drag, or a payload we did not write.
    return null;
  }
}
