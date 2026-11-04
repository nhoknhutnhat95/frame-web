"use client";

import { createContext, useContext } from "react";
import type { UploadPhase, UploadProgress } from "@/lib/upload-client";
import type { VideoSummaryDto } from "@/types/workflow-dto";

/**
 * How a card's first upload is going, as the board shows it (D163).
 *
 * The browser sending a file knows to the byte how far it has got, so the
 * person uploading is shown that. Everybody else is told only that it is on
 * its way, from what the server knows: the percentage is the uploader's.
 */
export interface CardUpload {
  state: NonNullable<VideoSummaryDto["uploadState"]>;
  /** How much has been sent, 0–100. Only in the browser sending it. */
  percent: number | null;
}

/** What each phase of this browser's own upload means for the card it fills. */
const STATE_OF_PHASE: Partial<Record<UploadPhase, CardUpload["state"]>> = {
  preparing: "uploading",
  uploading: "uploading",
  // Sent and being read on the server. Done is the moment before the board
  // catches up with the version it made.
  finalizing: "processing",
  done: "processing",
  error: "interrupted",
  cancelled: "interrupted",
};

function percentOf(sent: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.floor((sent / total) * 100));
}

/** The uploads this browser is sending, by the card each one fills. */
export function uploadsHereFrom(
  items: ReadonlyArray<Pick<UploadProgress, "videoId" | "phase" | "uploadedBytes" | "totalBytes">>,
): Map<string, CardUpload> {
  const byCard = new Map<string, CardUpload>();
  for (const item of items) {
    const state = item.videoId ? STATE_OF_PHASE[item.phase] : undefined;
    if (!item.videoId || !state) continue;
    byCard.set(item.videoId, {
      state,
      percent: state === "uploading" ? percentOf(item.uploadedBytes, item.totalBytes) : null,
    });
  }
  return byCard;
}

const UploadsHereContext = createContext<ReadonlyMap<string, CardUpload>>(new Map());

export const UploadsHereProvider = UploadsHereContext.Provider;

/**
 * How this card's first upload is going: this browser's own word when it is
 * the one sending it, the server's otherwise. Null for a card that has a
 * version, and for a link, which is never uploaded.
 */
export function useCardUpload(
  video: Pick<VideoSummaryDto, "id" | "uploadState" | "processingStatus">,
): CardUpload | null {
  const here = useContext(UploadsHereContext).get(video.id);
  if (video.processingStatus != null) return null;
  if (here) return here;
  return video.uploadState ? { state: video.uploadState, percent: null } : null;
}
