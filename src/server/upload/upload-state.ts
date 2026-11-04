import type { UploadSessionDocument } from "@/server/db/collections";

/**
 * Where the upload that makes a card's first version has got to (D163).
 *
 * A card is made the moment its upload starts, and given its version only once
 * the last byte is in and the file has been read. In between it has no version
 * — and it used to be drawn as a failed upload, red, for exactly as long as the
 * upload was going well. So the card's newest upload session is asked instead:
 * still sending, being put together and read on the server, or stopped before
 * it finished.
 *
 * A session hears nothing when the browser sending it is closed: it simply stops
 * being written to. So an upload that has gone quiet for long enough is taken to
 * have stopped, whatever its status still says.
 */

export type UploadState = "uploading" | "processing" | "interrupted";

/**
 * How long an upload may go without a chunk arriving before it is taken to have
 * stopped.
 *
 * Long on purpose. A chunk is several megabytes with three in flight at once,
 * and on a slow line one can take minutes; calling a slow upload stopped is the
 * very mistake this exists to undo.
 */
export const UPLOAD_QUIET_LIMIT_MS = 10 * 60_000;

/**
 * How long the server may take to put a finished upload together and read it:
 * one request however large the file, which says nothing until it is done.
 */
export const ASSEMBLY_QUIET_LIMIT_MS = 30 * 60_000;

export function uploadStateOf(
  session: Pick<UploadSessionDocument, "status" | "updatedAt" | "expiresAt"> | null | undefined,
  now: Date = new Date(),
): UploadState | null {
  if (!session) return null;
  const quietFor = now.getTime() - session.updatedAt.getTime();

  switch (session.status) {
    case "created":
    case "uploading":
      return session.expiresAt.getTime() > now.getTime() && quietFor <= UPLOAD_QUIET_LIMIT_MS
        ? "uploading"
        : "interrupted";
    case "assembling":
    // Done, with its version a moment from being linked — unless linking it
    // failed, which the same limit catches.
    case "completed":
      return quietFor <= ASSEMBLY_QUIET_LIMIT_MS ? "processing" : "interrupted";
    default:
      // Cancelled, expired, or refused while it was being put together.
      return "interrupted";
  }
}
