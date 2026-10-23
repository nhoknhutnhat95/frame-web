"use client";

import { useEffect, useRef, useState } from "react";

/**
 * How long after the browser last reported a drag over the page it is taken to
 * have gone. `dragover` fires every 350 ± 200 ms while something is held still
 * over a page, so this sits comfortably above the longest gap.
 */
export const DRAG_GONE_MS = 1000;

/** A drag carrying files from outside the browser — not a card off the board. */
export function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/**
 * Files dragged in from outside the browser and dropped anywhere on the page
 * (D155). Returns whether to invite the drop right now.
 *
 * Heard on the window rather than on an element. D074's drop zone was one
 * region under a full-screen invitation, so a drop a few pixels off it landed
 * nowhere and left the invitation up; here a drop anywhere is a drop. And the
 * invitation lasts exactly as long as the browser keeps reporting the drag:
 * it goes on the drop, the moment the drag leaves the window, and otherwise a
 * second after the last report, however the drag ended — so it cannot stick.
 *
 * Only a drag that carries files counts: a card on its way to a folder carries
 * the board's own type and is left to the board. While a dialog is open, or
 * when this page takes no uploads, a dropped file is still caught — left
 * alone, the browser would open it in place of the app — and then ignored.
 * A file input is the exception: dropping onto one is how it is filled.
 */
export function useFileDrop({
  enabled,
  onFiles,
}: {
  enabled: boolean;
  onFiles: (files: File[]) => void;
}): boolean {
  const [isOver, setIsOver] = useState(false);
  const latest = useRef(onFiles);
  useEffect(() => {
    latest.current = onFiles;
  }, [onFiles]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      clearTimeout(timer);
      setIsOver(false);
    };
    const accepting = () => enabled && !document.querySelector(OPEN_DIALOG);

    const onDragOver = (event: DragEvent) => {
      if (!carriesFiles(event) || isFileInput(event.target)) return;
      event.preventDefault();
      const takes = accepting();
      if (event.dataTransfer) event.dataTransfer.dropEffect = takes ? "copy" : "none";
      if (!takes) {
        hide();
        return;
      }
      setIsOver(true);
      clearTimeout(timer);
      timer = setTimeout(hide, DRAG_GONE_MS);
    };

    const onDragLeave = (event: DragEvent) => {
      // Out of the window altogether: no element will hear of the drag again,
      // so this is the moment to say so rather than a second later.
      if (event.relatedTarget == null && outsideViewport(event)) hide();
    };

    const onDrop = (event: DragEvent) => {
      if (!carriesFiles(event) || isFileInput(event.target)) return;
      event.preventDefault();
      hide();
      if (!accepting()) return;
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) latest.current(files);
    };

    window.addEventListener("dragenter", onDragOver);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("dragenter", onDragOver);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [enabled]);

  return enabled && isOver;
}

/** A dialog open over the page, which a drop behind it must not reach. */
const OPEN_DIALOG = '[role="dialog"], [role="alertdialog"]';

function isFileInput(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement && target.type === "file";
}

function outsideViewport(event: DragEvent): boolean {
  return (
    event.clientX <= 0 ||
    event.clientY <= 0 ||
    event.clientX >= window.innerWidth ||
    event.clientY >= window.innerHeight
  );
}
