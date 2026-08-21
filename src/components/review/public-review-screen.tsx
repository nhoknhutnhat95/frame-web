"use client";

import { Eye, MessageSquare } from "lucide-react";
import { VideoReviewPlayer } from "@/components/review/video-review-player";
import type { AssetDto, CommentDto } from "@/types/dto";
import type { SharePermission } from "@/schemas/share-link";

interface PublicReviewScreenProps {
  asset: AssetDto;
  comments: CommentDto[];
  token: string;
  permission: SharePermission;
  pollIntervalMs: number;
}

/**
 * The share-link review experience.
 *
 * Reuses the same player as the authenticated screen, pointed at the token
 * routes. Guests never see workspace navigation, and only public comments are
 * ever returned to them.
 */
export function PublicReviewScreen({
  asset,
  comments,
  token,
  permission,
  pollIntervalMs,
}: PublicReviewScreenProps) {
  const canComment = permission === "comment";

  return (
    <VideoReviewPlayer
      asset={asset}
      initialComments={comments}
      pollIntervalMs={pollIntervalMs}
      canComment={canComment}
      guestMode
      // A guest comment is public by definition, so there is nothing to choose.
      showVisibilitySelector={false}
      api={{
        listComments: `/api/review/${token}/comments`,
        createComment: `/api/review/${token}/comments`,
        streamUrl: `/api/review/${token}/stream`,
        renditionsUrl: `/api/review/${token}/renditions`,
        posterUrl: null,
      }}
      header={
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-4">
          {canComment ? (
            <>
              <MessageSquare className="size-3.5 text-muted-foreground" aria-hidden />
              <span className="text-xs text-muted-foreground">
                You can leave comments on this video. They are visible to everyone with the link.
              </span>
            </>
          ) : (
            <>
              <Eye className="size-3.5 text-muted-foreground" aria-hidden />
              <span className="text-xs text-muted-foreground">This link is view only.</span>
            </>
          )}
        </div>
      }
    />
  );
}
