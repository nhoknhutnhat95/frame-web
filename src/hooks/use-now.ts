"use client";

import { useSyncExternalStore } from "react";

/**
 * The browser's clock, ticking, and `null` while rendering on the server.
 *
 * A countdown is the difference between two clocks and only one of them is the
 * reader's. Rendering it on the server sends the server's minute — and, once a
 * date is formatted, the server's locale and timezone with it — and React tears
 * the two apart at hydration. `useSyncExternalStore` is the shape that says so:
 * the server snapshot is `null`, the client's is a real time, and the first
 * client render matches the HTML before adopting the browser's own.
 *
 * One interval for every countdown on screen rather than one each. A board can
 * hold fifty cards, and fifty timers waking on their own schedules is fifty
 * renders where one would do.
 */

/** A minute of resolution is plenty for a 5 or 24 hour window. */
const TICK_MS = 30_000;

let current = 0;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    current = Date.now();
    timer = setInterval(() => {
      current = Date.now();
      for (const each of listeners) each();
    }, TICK_MS);
  }
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/**
 * Cached between ticks on purpose: `useSyncExternalStore` calls this during
 * render and loops forever on a value that is new every time it is asked for.
 */
function getSnapshot(): number {
  if (current === 0) current = Date.now();
  return current;
}

function getServerSnapshot(): null {
  return null;
}

export function useNow(): number | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
