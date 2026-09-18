import type { AssetDocument } from "@/server/db/collections";

/**
 * How a running encode shows it is still running, and how that is read.
 *
 * A worker claims an asset by writing `renditionClaimedAt`. Encodes used to fit
 * inside the thirty minutes ffmpeg was allowed, so the claim was written once
 * and trusted for an hour. An AV1 master copied to H.264 can take hours on a
 * small server (D138), so the worker now writes the claim again every
 * `CLAIM_KEEPALIVE_MS` for as long as ffmpeg runs, and anything that reads the
 * status can tell a live encode from one whose worker died with it held.
 */

/** How often a running encode renews its claim, and the worker its heartbeat. */
export const CLAIM_KEEPALIVE_MS = 30_000;

/** How long a claim may go unrenewed before the encode is taken to be gone. */
export const CLAIM_LIVE_MS = 3 * 60_000;

export type RenditionStatus = "pending" | "running" | "done" | "error";

/**
 * The status to show for an asset's copies.
 *
 * "running" only while the claim is being renewed. A claim left behind by a
 * worker that died reads as "pending" — which is what it is, waiting for a
 * worker to take it back — so the review page stops promising progress and,
 * after the usual wait, says the queue may not be moving.
 */
export function reportedRenditionStatus(
  asset: Pick<AssetDocument, "renditionStatus" | "renditionClaimedAt">,
  now: Date = new Date(),
): RenditionStatus {
  const status = asset.renditionStatus ?? "done";
  if (status !== "running") return status;

  const claimedAt = asset.renditionClaimedAt?.getTime();
  return claimedAt != null && now.getTime() - claimedAt <= CLAIM_LIVE_MS ? "running" : "pending";
}
