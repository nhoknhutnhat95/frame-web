import { MEDIA_KINDS, type MediaKind } from "@/lib/media-kind";

/**
 * A card's lines of versions, read the same way wherever the answer is needed.
 *
 * Each kind is its own line. A card's script and the cut made from it are both
 * v1, so "which version is this" and "is this a revision at all" are questions
 * about a line and never about the card. The card menu and the upload dialog
 * both ask them, and they were drifting: the menu offered "Add video, audio,
 * image" and the dialog it opened called the same upload a new version.
 */

export interface VersionOnALine {
  kind: MediaKind;
  versionNumber: number;
}

/** The next number on one kind's line. 1 when the line does not exist yet. */
export function nextNumberOnLine(versions: VersionOnALine[], kind: MediaKind): number {
  return (
    versions
      .filter((version) => version.kind === kind)
      .reduce((top, version) => Math.max(top, version.versionNumber), 0) + 1
  );
}

/** Whether adding this kind starts its line rather than revising it. */
export function startsALine(versions: VersionOnALine[], kind: MediaKind): boolean {
  return nextNumberOnLine(versions, kind) === 1;
}

/**
 * What the card is waiting for, in the words of the thing being added.
 *
 * Null when every open line already has something on it, which is when the
 * upload really is a revision and should be called one.
 */
export function kindsThatWouldStartALine(
  acceptsKinds: MediaKind[],
  versions: VersionOnALine[],
): MediaKind[] | null {
  const open = MEDIA_KINDS.filter(
    (kind) => kind !== "script" && acceptsKinds.includes(kind),
  );
  if (open.length === 0) return null;
  // A line that is open *and* already has something on it means the next upload
  // of that kind is a revision, whatever else the card could also take.
  if (open.some((kind) => !startsALine(versions, kind))) return null;
  return open;
}
