"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, FileText, ListChecks } from "lucide-react";
import { VideoReviewPlayer } from "@/components/review/video-review-player";
import { WorkflowBar } from "@/components/workflow/workflow-bar";
import { VersionSelector } from "@/components/workflow/version-selector";
import { ChangesPanel } from "@/components/workflow/changes-panel";
import { ShareDialog } from "@/components/share/share-dialog";
import { ScriptWindow } from "@/components/review/script-window";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CommentDto } from "@/types/dto";
import type {
  ClientReviewRequestSummaryDto,
  DecisionSummaryDto,
  DeletedVersionDto,
  FeedbackResolutionDto,
  ScriptSourceDto,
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
  projectId: string;
  projectName: string;
  video: { id: string; title: string; currentVersionId: string | null };
  versions: VersionSummaryDto[];
  /** Versions taken off the card, shown in the history where they stood. */
  deletedVersions: DeletedVersionDto[];
  selectedVersion: VersionSummaryDto;
  comments: CommentDto[];
  sourceComments: CommentDto[];
  decisions: DecisionSummaryDto[];
  resolutions: FeedbackResolutionDto[];
  /** The script this was made from. Null on a script, and on anything without one. */
  script: ScriptSourceDto | null;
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
  projectId,
  projectName,
  video,
  versions,
  deletedVersions,
  selectedVersion,
  comments,
  sourceComments,
  decisions,
  resolutions,
  script,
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
  const [showScript, setShowScript] = useState(false);
  const projectHref = `/projects/${projectId}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* One row on a desktop. On a phone the actions drop to a second row
          rather than off the end of the first, and the breadcrumb, which has
          no width of its own to insist on, takes what is left of the first. */}
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-1.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href={projectHref}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label="Về dự án"
            >
              <ChevronLeft className="size-4" aria-hidden />
            </Link>
          </TooltipTrigger>
          <TooltipContent>Về {projectName}</TooltipContent>
        </Tooltip>

        <nav aria-label="Đường dẫn" className="flex min-w-32 flex-1 items-center gap-1.5 text-sm">
          <Link
            href={projectHref}
            className="max-w-[45%] truncate text-muted-foreground transition-colors duration-150 hover:text-foreground"
          >
            {projectName}
          </Link>
          <span className="shrink-0 text-muted-foreground">/</span>
          <span className="min-w-0 truncate font-medium" aria-current="page" title={video.title}>
            {video.title}
          </span>
        </nav>

        <VersionSelector
          versions={versions}
          deletedVersions={deletedVersions}
          selectedId={selectedVersion.id}
        />

        {/* Everything that acts on the content, as one unit, so it wraps as
            one. Below `sm` the labels give way to their icons: the second row
            of a phone is not wide enough for four words per button either. */}
        <div className="ml-auto flex items-center gap-2 whitespace-nowrap">
          {total > 1 ? (
            <div className="flex items-center gap-1">
              <Link
                href={previousHref ?? "#"}
                aria-disabled={previousHref == null}
                aria-label="Nội dung trước"
                className={NAV_BUTTON}
                onClick={(event) => previousHref == null && event.preventDefault()}
              >
                <ChevronLeft className="size-4" aria-hidden />
              </Link>
              <span className="min-w-10 text-center text-xs text-muted-foreground tabular-nums">
                {position}/{total}
              </span>
              <Link
                href={nextHref ?? "#"}
                aria-disabled={nextHref == null}
                aria-label="Nội dung sau"
                className={NAV_BUTTON}
                onClick={(event) => nextHref == null && event.preventDefault()}
              >
                <ChevronRight className="size-4" aria-hidden />
              </Link>
            </div>
          ) : null}

          {/* Only where there is one to read. A script has no script of its
            own, and neither has anything uploaded before the link existed on a
            card that never carried one. */}
          {script ? (
            <button
              type="button"
              onClick={() => setShowScript((open) => !open)}
              aria-pressed={showScript}
              title={showScript ? "Ẩn kịch bản" : "Kịch bản"}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <FileText className="size-3.5" aria-hidden />
              <span className="sr-only sm:not-sr-only">
                {showScript ? "Ẩn kịch bản" : "Kịch bản"}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setShowChanges((open) => !open)}
            aria-pressed={showChanges}
            title={showChanges ? "Ẩn thay đổi" : "Thay đổi & quyết định"}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ListChecks className="size-3.5" aria-hidden />
            <span className="sr-only sm:not-sr-only">
              {showChanges ? "Ẩn thay đổi" : "Thay đổi & quyết định"}
            </span>
          </button>

          {canShare ? <ShareDialog assetId={selectedVersion.id} /> : null}
        </div>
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
            aria-label="Thay đổi và quyết định"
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

      {/* Last in the tree and floating over everything: it belongs to the
          screen rather than to the player, so scrubbing, commenting and even
          changing version all carry on underneath it. */}
      {script && showScript ? (
        <ScriptWindow script={script} projectId={projectId} onClose={() => setShowScript(false)} />
      ) : null}
    </div>
  );
}
