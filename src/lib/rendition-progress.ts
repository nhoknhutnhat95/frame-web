import type { AssetDto } from "@/types/dto";

/**
 * What to say about the smaller copies of a version.
 *
 * The encode happens in a worker, and a worker is a separate process somebody
 * has to be running. When none is, a queued version sits `pending` forever —
 * and a spinner that never resolves is worse than no spinner, because it
 * promises something that is not going to happen.
 *
 * So a queue that has not moved for a while stops claiming to be working. It
 * cannot tell "nobody started the worker" from "the worker is busy with a
 * feature film ahead of you", and it does not pretend to: it says the copies
 * are not there, which is true either way.
 */

export type RenditionProgress =
  /** Nothing to choose between, and nothing coming. */
  | "none"
  /** Being encoded now, or waiting its turn behind something. */
  | "working"
  /** Queued long enough that no encoder appears to be running. */
  | "stalled"
  /** At least one smaller copy is available. */
  | "ready";

/**
 * How long a version may sit queued before the wait stops reading as progress.
 *
 * Generous next to the work itself — a 27-second 1080p clip encodes in about
 * two seconds, and a twenty-three minute one in under two minutes — so this is
 * only reached when nothing is processing the queue at all.
 */
export const STALLED_AFTER_MS = 15 * 60_000;

export function renditionProgress(
  asset: Pick<AssetDto, "renditions" | "renditionStatus" | "renditionQueuedAt" | "createdAt">,
  now: Date = new Date(),
): RenditionProgress {
  if (asset.renditions.length > 0) return "ready";
  if (asset.renditionStatus === "done" || asset.renditionStatus === "error") return "none";

  // When it joined the queue, not when it was uploaded. A version re-queued
  // after a fix has waited since then; measuring from the upload would call it
  // stalled the instant it was queued.
  const queuedAt = Date.parse(asset.renditionQueuedAt ?? asset.createdAt);
  if (!Number.isFinite(queuedAt)) return "working";
  return now.getTime() - queuedAt > STALLED_AFTER_MS ? "stalled" : "working";
}
