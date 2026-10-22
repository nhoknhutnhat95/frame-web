"use client";

import { useEffect } from "react";

/**
 * Asks again every so often, while anybody can see the answer.
 *
 * Runs `poll` at once and then every `intervalMs` while the tab is visible,
 * stops while it is hidden — which costs nothing when nobody is looking — and
 * asks again the moment it is shown, so whatever arrived meanwhile is there on
 * return rather than up to one interval later.
 *
 * Polling, not a socket: the notification bell has worked this way since it
 * was written, and what it waits for — somebody else's action — is never in a
 * hurry. `poll` should be memoised; a new function restarts the cycle.
 */
export function useVisiblePoll(poll: () => void | Promise<void>, intervalMs: number): void {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      void poll();
      timer ??= setInterval(() => void poll(), intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    const onVisibility = () => (document.hidden ? stop() : start());
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [poll, intervalMs]);
}
