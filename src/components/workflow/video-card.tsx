"use client";

import Link from "next/link";
import Image from "next/image";
import { Film, MessageSquare } from "lucide-react";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import { formatDuration, formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { TagSummaryDto, VideoSummaryDto } from "@/types/workflow-dto";

const TAG_CLASS: Record<string, string> = {
  violet: "bg-chart-1/15 text-chart-1",
  blue: "bg-chart-2/15 text-chart-2",
  emerald: "bg-success/15 text-success",
  amber: "bg-warning/15 text-warning",
  rose: "bg-chart-5/15 text-chart-5",
  cyan: "bg-chart-2/15 text-chart-2",
  slate: "bg-muted text-muted-foreground",
};

interface VideoCardProps {
  video: VideoSummaryDto;
  tags: TagSummaryDto[];
  href: string;
}

/** One card per logical video, whatever its version count. */
export function VideoCard({ video, tags, href }: VideoCardProps) {
  const videoTags = tags.filter((tag) => video.tagIds.includes(tag.id));

  return (
    <article className="group flex flex-col gap-2">
      <Link
        href={href}
        className="focus-visible:ring-ring rounded-lg focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--background)] focus-visible:outline-none"
      >
        <div className="bg-panel relative aspect-video w-full overflow-hidden rounded-lg">
          {video.posterUrl ? (
            <Image
              src={video.posterUrl}
              alt=""
              fill
              sizes="320px"
              className="object-cover"
              loading="lazy"
              unoptimized
            />
          ) : (
            <div className="flex size-full items-center justify-center">
              <Film className="text-muted-foreground size-6" aria-hidden />
            </div>
          )}

          <span className="bg-background/85 absolute top-1.5 left-1.5 rounded px-1.5 py-0.5 font-mono text-[10px]">
            v{video.currentVersionNumber}
          </span>

          {video.durationMs ? (
            <span className="bg-background/85 absolute right-1.5 bottom-1.5 rounded px-1.5 py-0.5 font-mono text-[10px]">
              {formatDuration(video.durationMs)}
            </span>
          ) : null}
        </div>
      </Link>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-medium" title={video.title}>
            {video.title}
          </p>
          {video.workflowStatus ? <WorkflowStatusBadge status={video.workflowStatus} /> : null}
        </div>

        {videoTags.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {videoTags.slice(0, 4).map((tag) => (
              <span
                key={tag.id}
                className={cn(
                  "rounded px-1.5 py-0.5 text-[10px] font-medium",
                  TAG_CLASS[tag.color] ?? TAG_CLASS.slate,
                )}
              >
                {tag.name}
              </span>
            ))}
            {videoTags.length > 4 ? (
              <span className="text-muted-foreground text-[10px]">
                +{videoTags.length - 4}
              </span>
            ) : null}
          </div>
        ) : null}

        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          <span className="truncate">{video.createdByName ?? "Unknown"}</span>
          <span>·</span>
          <span className="shrink-0">{formatRelativeTime(video.updatedAt)}</span>
          {video.unresolvedFeedbackCount > 0 ? (
            <>
              <span>·</span>
              <span className="text-warning flex shrink-0 items-center gap-0.5">
                <MessageSquare className="size-3" aria-hidden />
                {video.unresolvedFeedbackCount}
              </span>
            </>
          ) : null}
        </p>
      </div>
    </article>
  );
}
