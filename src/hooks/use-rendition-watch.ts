"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api-client";
import { renditionProgress } from "@/lib/rendition-progress";
import type { AssetDto } from "@/types/dto";

/**
 * Notices when a worker finishes making the smaller copies.
 *
 * The page is server-rendered, so the quality picker holds whatever was true
 * when it loaded. Without this the copies only appear on a reload, which is
 * exactly the sort of thing nobody thinks to try.
 *
 * A small poll rather than a stream, for a reason rather than out of habit:
 * the database is a standalone, so there are no change streams for the server
 * to react to. An SSE endpoint would poll the same rows internally and hold a
 * connection open per viewer to deliver, at most, one message. Here the
 * question is one small response, and asking stops the moment it is answered.
 */

const INTERVAL_MS = 5_000;

export function useRenditionWatch(asset: AssetDto, statusUrl: string): void {
  const router = useRouter();
  // Only while something is expected. A version with no copies coming, or with
  // them already here, asks nothing at all.
  const isWaiting = renditionProgress(asset) === "working";
  const shownStatus = asset.renditionStatus;

  useEffect(() => {
    if (!isWaiting) return;

    let stopped = false;

    async function check() {
      // A background tab is not watching anything, so it need not ask.
      if (document.visibilityState === "hidden") return;
      try {
        const state = await apiFetch<{ renditionStatus: string; heights: number[] }>(statusUrl);
        if (stopped) return;
        // Copies to offer, or any change from what the page shows — a worker
        // taking it, a finish with none, a worker that stopped renewing its
        // claim — is worth a re-render. "Running" again is not: it used to
        // re-render every five seconds for the whole encode, which a long
        // copy made into hours of it (D138).
        if (state.heights.length > 0 || state.renditionStatus !== shownStatus) {
          router.refresh();
        }
      } catch {
        // A failed poll is not worth reporting: the next one is five seconds
        // away, and the page is perfectly usable in the meantime.
      }
    }

    const timer = setInterval(() => void check(), INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [isWaiting, shownStatus, statusUrl, router]);
}
