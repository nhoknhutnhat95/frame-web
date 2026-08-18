"use client";

import { useRouter } from "next/navigation";
import { ReviewTopBar } from "@/components/review/review-top-bar";
import { VideoReviewPlayer } from "@/components/review/video-review-player";
import type { AssetDto, CommentDto } from "@/types/dto";

interface ReviewScreenProps {
  asset: AssetDto;
  comments: CommentDto[];
  pollIntervalMs: number;
  canComment: boolean;
  canShare: boolean;
  projectName: string;
  projectHref: string;
  position: number;
  total: number;
  previousHref: string | null;
  nextHref: string | null;
}

/**
 * Authenticated review screen. Wires the shared player to the app's own API
 * routes; the public share page does the same with the token routes.
 */
export function ReviewScreen({
  asset,
  comments,
  pollIntervalMs,
  canComment,
  canShare,
  projectName,
  projectHref,
  position,
  total,
  previousHref,
  nextHref,
}: ReviewScreenProps) {
  const router = useRouter();

  return (
    <VideoReviewPlayer
      asset={asset}
      initialComments={comments}
      pollIntervalMs={pollIntervalMs}
      canComment={canComment}
      showVisibilitySelector
      api={{
        listComments: `/api/assets/${asset.id}/comments`,
        createComment: `/api/assets/${asset.id}/comments`,
        streamUrl: `/api/assets/${asset.id}/stream`,
        posterUrl: asset.posterUrl,
      }}
      onPreviousAsset={previousHref ? () => router.push(previousHref) : undefined}
      onNextAsset={nextHref ? () => router.push(nextHref) : undefined}
      header={
        <ReviewTopBar
          projectName={projectName}
          projectHref={projectHref}
          assetName={asset.displayName}
          assetId={asset.id}
          position={position}
          total={total}
          previousHref={previousHref}
          nextHref={nextHref}
          canShare={canShare}
        />
      }
    />
  );
}
