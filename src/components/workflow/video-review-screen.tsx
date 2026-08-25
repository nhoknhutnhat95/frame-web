"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { VideoReviewPlayer } from "@/components/review/video-review-player";
import { WorkflowBar } from "@/components/workflow/workflow-bar";
import { VersionSelector } from "@/components/workflow/version-selector";
import { ChangesPanel } from "@/components/workflow/changes-panel";
import { ShareDialog } from "@/components/share/share-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CommentDto } from "@/types/dto";
import type {
  ClientReviewRequestSummaryDto,
  DecisionSummaryDto,
  FeedbackResolutionDto,
  VersionSummaryDto,
  WorkflowCapabilitiesDto,
} from "@/types/workflow-dto";
import type { CommentAudience } from "@/schemas/comment";

/**
 * The Phase 2 review screen: the MVP player, wrapped in the workflow.
 *
 * The player is reused unchanged. What Phase 2 adds around it is the version
 * selector, the status and decision bar, and the changes panel — all keyed to
 * the version currently being viewed.
 */

const NAV_BUTTON =
  "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-disabled:pointer-events-none aria-disabled:opacity-35";

interface VideoReviewScreenProps {
  workspaceSlug: string;
  projectId: string;
  projectName: string;
  video: { id: string; title: string; currentVersionId: string | null };
  versions: VersionSummaryDto[];
  selectedVersion: VersionSummaryDto;
  comments: CommentDto[];
  sourceComments: CommentDto[];
  decisions: DecisionSummaryDto[];
  resolutions: FeedbackResolutionDto[];
  request: ClientReviewRequestSummaryDto | null;
  pollIntervalMs: number;
  capabilities: WorkflowCapabilitiesDto;
  canComment: boolean;
  canShare: boolean;
  defaultAudience: CommentAudience;
  /** Position within the project, for prev/next navigation. */
  position: number;
  total: number;
  previousHref: string | null;
  nextHref: string | null;
}

export function VideoReviewScreen({
  workspaceSlug,
  projectId,
  projectName,
  video,
  versions,
  selectedVersion,
  comments,
  sourceComments,
  decisions,
  resolutions,
  request,
  pollIntervalMs,
  capabilities,
  canComment,
  canShare,
  defaultAudience,
  position,
  total,
  previousHref,
  nextHref,
}: VideoReviewScreenProps) {
  const [showChanges, setShowChanges] = useState(false);
  const projectHref = `/w/${workspaceSlug}/projects/${projectId}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-3">
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href={projectHref}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label="Back to project"
            >
              <ChevronLeft className="size-4" aria-hidden />
            </Link>
          </TooltipTrigger>
          <TooltipContent>Back to {projectName}</TooltipContent>
        </Tooltip>

        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
          <Link
            href={projectHref}
            className="shrink-0 text-muted-foreground transition-colors duration-150 hover:text-foreground"
          >
            {projectName}
          </Link>
          <span className="shrink-0 text-muted-foreground">/</span>
          <span className="truncate font-medium" aria-current="page" title={video.title}>
            {video.title}
          </span>
        </nav>

        <VersionSelector versions={versions} selectedId={selectedVersion.id} />

        <div className="flex-1" />

        {total > 1 ? (
          <div className="flex items-center gap-1">
            <Link
              href={previousHref ?? "#"}
              aria-disabled={previousHref == null}
              aria-label="Previous asset"
              className={NAV_BUTTON}
              onClick={(event) => previousHref == null && event.preventDefault()}
            >
              <ChevronLeft className="size-4" aria-hidden />
            </Link>
            <span className="min-w-16 text-center text-xs text-muted-foreground">
              {position} of {total}
            </span>
            <Link
              href={nextHref ?? "#"}
              aria-disabled={nextHref == null}
              aria-label="Next asset"
              className={NAV_BUTTON}
              onClick={(event) => nextHref == null && event.preventDefault()}
            >
              <ChevronRight className="size-4" aria-hidden />
            </Link>
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => setShowChanges((open) => !open)}
          aria-pressed={showChanges}
          className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {showChanges ? "Hide changes" : "Changes & decisions"}
        </button>

        {canShare ? <ShareDialog assetId={selectedVersion.id} /> : null}
      </header>

      <WorkflowBar
        version={selectedVersion}
        request={request}
        capabilities={capabilities}
        videoTitle={video.title}
      />

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <VideoReviewPlayer
            // Remounting on version change resets playback, comments and the
            // annotation overlay together, so nothing leaks between versions.
            key={selectedVersion.id}
            asset={selectedVersion}
            initialComments={comments}
            pollIntervalMs={pollIntervalMs}
            canComment={canComment && !capabilities.isViewingOldVersion}
            // Only on the current version: replacing the card's frame from an
            // old cut would show something nobody is looking at any more.
            canSetThumbnail={capabilities.canEditMetadata && !capabilities.isViewingOldVersion}
            showVisibilitySelector={!capabilities.isClientReviewer}
            defaultAudience={defaultAudience}
            api={{
              listComments: `/api/assets/${selectedVersion.id}/comments`,
              createComment: `/api/assets/${selectedVersion.id}/comments`,
              streamUrl: `/api/assets/${selectedVersion.id}/stream`,
              renditionsUrl: `/api/assets/${selectedVersion.id}/renditions`,
              posterUrl: selectedVersion.posterUrl,
            }}
            header={null}
          />
        </div>

        {showChanges ? (
          <aside
            className="hidden w-[340px] shrink-0 flex-col border-l border-border bg-panel lg:flex"
            aria-label="Changes and decisions"
          >
            <ChangesPanel
              version={selectedVersion}
              resolutions={resolutions}
              sourceComments={sourceComments}
              decisions={decisions}
            />
          </aside>
        ) : null}
      </div>
    </div>
  );
}
