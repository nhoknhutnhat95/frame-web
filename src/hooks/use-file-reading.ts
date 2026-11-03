"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { describeCodec, type CodecNotice } from "@/lib/media-probe";

/** How long a file may take to read before the screen says it is reading it. */
export const READING_SHOWN_AFTER_MS = 150;

/**
 * Reads a chosen file before anything opens on it (D155).
 *
 * A video's header is up to 2.5 MB read and scanned. Done while the upload
 * dialog was opening, it made the dialog stutter — and the dialog, open
 * already, never heard what the read found. So the file is read first and the
 * dialog opens once, whole.
 *
 * After a drop the reading is named at once: the box that invited the drop is
 * still on screen and turns into it, so there is never a moment with nothing.
 * After a pick, a read quick enough not to notice shows nothing, and a slower
 * one names the file until it is done.
 *
 * Kept out of the dialog because an effect that set state from it is what the
 * compiler rules forbid; the caller starts it from an event, which may wait.
 *
 * `transcode` is the server's `TRANSCODE`, which changes what the notice says
 * about a file that would be copied (D162).
 */
export function useFileReading(
  onRead: (file: File, notice: CodecNotice | null) => void,
  transcode: boolean,
): {
  /** The file being read, once that has taken long enough to say so. */
  readingName: string | null;
  read: (file: File, options?: { atOnce?: boolean }) => void;
} {
  const [readingName, setReadingName] = useState<string | null>(null);
  const latest = useRef(onRead);
  useEffect(() => {
    latest.current = onRead;
  }, [onRead]);

  const read = useCallback(
    (file: File, options: { atOnce?: boolean } = {}) => {
      let slow: ReturnType<typeof setTimeout> | undefined;
      if (options.atOnce) setReadingName(file.name);
      else slow = setTimeout(() => setReadingName(file.name), READING_SHOWN_AFTER_MS);
      void describeCodec(file, { transcode })
        // Reading is a courtesy; a file that cannot be read still goes on.
        .catch(() => null)
        .then((notice) => {
          clearTimeout(slow);
          setReadingName(null);
          latest.current(file, notice);
        });
    },
    [transcode],
  );

  return { readingName, read };
}
