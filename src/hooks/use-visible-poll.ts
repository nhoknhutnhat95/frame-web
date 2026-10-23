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
 *
 * `atStart: false` skips the ask as the page opens, for a page whose own
 * render is as fresh as an answer would be (D159). Coming back to the tab
 * still asks at once: by then it may be minutes old.
 */
export function useVisiblePoll(
  poll: () => void | Promise<void>,
  intervalMs: number,
  { atStart = true }: { atStart?: boolean } = {},
): void {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;

    const start = (now: boolean) => {
      if (now) void poll();
      timer ??= setInterval(() => void poll(), intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    const onVisibility = () => (document.hidden ? stop() : start(true));
    if (!document.hidden) start(atStart);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [poll, intervalMs, atStart]);
}
