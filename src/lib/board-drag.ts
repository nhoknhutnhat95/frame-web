/**
 * The drag protocol for the project board.
 *
 * Two kinds of drag land on the same page and mean opposite things: a file from
 * the desktop is an upload, and a card from the board is a move. They have to be
 * told apart during `dragover`, where the payload is unreadable — only the list
 * of types is exposed — so each kind is identified by a MIME type it carries.
 *
 * The custom type matters for a second reason: a browser will happily start its
 * own drag from an image or a link inside a card, and Chrome hands that dragged
 * thumbnail over as an image file. Without a type of our own there is no way to
 * tell that apart from someone dropping a real file.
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

/** True for a drag of files from outside the page. */
export function isFileDrag(event: MaybeDrag): boolean {
  return typesOf(event).includes("Files");
}

/** True for a drag that started on this board. */
export function isBoardDrag(event: MaybeDrag): boolean {
  return typesOf(event).includes(BOARD_DRAG_MIME);
}

/**
 * Whether the files arrived by being dragged in, rather than chosen in a picker.
 *
 * The two land in the same handler and mean different things: a drag is one
 * considered gesture and can afford a dialog, while the picker is the quick
 * path and going straight to the queue is the point of it. A change event
 * carries no `dataTransfer` at all, which is what separates them.
 */
export function isDragEvent(event: unknown): boolean {
  return (event as MaybeDrag)?.dataTransfer != null;
}

/**
 * Whether an event should be treated as files arriving for upload.
 *
 * The file picker fires a change event with no `dataTransfer` at all, and that
 * is still an upload — so the question is not "does this carry files" but "is
 * this a drag that does not".
 */
export function isUploadSource(event: unknown): boolean {
  const candidate = event as MaybeDrag;
  if (candidate?.dataTransfer == null) return true;
  return isFileDrag(candidate);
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
