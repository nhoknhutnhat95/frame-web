"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { useVisiblePoll } from "@/hooks/use-visible-poll";

/** How often an open project asks for what others changed in it (D159). */
export const PROJECT_REFRESH_MS = 15_000;

/**
 * Something somebody is in the middle of: a dialog, a menu, a card being
 * dragged. A refresh then would move what they are looking at under them.
 */
const BUSY = '[role="dialog"], [role="alertdialog"], [role="menu"], [data-dragging="true"]';

/**
 * Brings in what others changed in the project being looked at (D159).
 *
 * A card added, a version reviewed, a comment, a folder moved: the page is
 * drawn again from the server every so often while it can be seen, and at
 * once on coming back to its tab. Not as it opens, which is as fresh as it
 * gets; and not while somebody is in the middle of something, which waits for
 * the next turn. Drawn again rather than patched: the server already knows how
 * to draw it, and what the person has typed or chosen on it stays put.
 */
export function useProjectRefresh(intervalMs: number = PROJECT_REFRESH_MS): void {
  const router = useRouter();
  const refresh = useCallback(() => {
    if (document.querySelector(BUSY)) return;
    router.refresh();
  }, [router]);
  useVisiblePoll(refresh, intervalMs, { atStart: false });
}
