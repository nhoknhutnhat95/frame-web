"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowDownAZ, Check, Layers, ListFilter, Plus, Tag as TagIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { VideoCard } from "@/components/workflow/video-card";
import { EmptyState } from "@/components/common/empty-state";
import { workflowStatusLabel } from "@/components/workflow/workflow-status-badge";
import { cn } from "@/lib/utils";
import type { TagSummaryDto, VideoSummaryDto, WorkflowStatusDto } from "@/types/workflow-dto";

/**
 * The Videos tab.
 *
 * Filter, sort and grouping all live in the URL, so a filtered view can be
 * copied to a colleague and opens the same way. Grouping by tag deliberately
 * shows a video under each of its tags: the same record, listed where a person
 * would look for it.
 */

const SORT_LABELS: Record<string, string> = {
  "updated-desc": "Recently updated",
  "updated-asc": "Oldest updated",
  "name-asc": "Name A–Z",
  "name-desc": "Name Z–A",
  "created-desc": "Newest first",
};

const STATUS_OPTIONS: WorkflowStatusDto[] = [
  "draft",
  "pending_internal_review",
  "internal_changes_requested",
  "pending_client_review",
  "client_changes_requested",
  "approved",
];

interface ProjectVideosTabProps {
  workspaceSlug: string;
  projectId: string;
  videos: VideoSummaryDto[];
  tags: TagSummaryDto[];
  viewerId: string | null;
  canCreate: boolean;
  canEditVideos: boolean;
  canAdministerVideos: boolean;
  onCreate?: () => void;
}

export function ProjectVideosTab({
  workspaceSlug,
  projectId,
  videos,
  tags,
  viewerId,
  canCreate,
  canEditVideos,
  canAdministerVideos,
  onCreate,
}: ProjectVideosTabProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(searchParams.get("search") ?? "");

  const selectedTagIds = useMemo(
    () => new Set((searchParams.get("tagIds") ?? "").split(",").filter(Boolean)),
    [searchParams],
  );
  const selectedStatuses = useMemo(
    () => new Set((searchParams.get("status") ?? "").split(",").filter(Boolean)),
    [searchParams],
  );
  const sort = searchParams.get("sort") ?? "updated-desc";
  const groupBy = searchParams.get("groupBy") ?? "none";

  const setParams = useCallback(
    (changes: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value == null || value === "") params.delete(key);
        else params.set(key, value);
      }
      router.replace(`?${params.toString()}`, { scroll: false });
    },
    [router, searchParams],
  );

  function toggleSetParam(key: string, current: Set<string>, value: string) {
    const next = new Set(current);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setParams({ [key]: [...next].join(",") });
  }

  const href = (video: VideoSummaryDto) =>
    `/w/${workspaceSlug}/projects/${projectId}/videos/${video.id}`;

  const groups = useMemo(() => {
    if (groupBy === "tag") {
      const byTag: Array<{ key: string; label: string; videos: VideoSummaryDto[] }> = tags.map(
        (tag) => ({
          key: tag.id,
          label: tag.name,
          videos: videos.filter((video) => video.tagIds.includes(tag.id)),
        }),
      );
      const untagged = videos.filter((video) => video.tagIds.length === 0);
      if (untagged.length > 0) byTag.push({ key: "untagged", label: "Untagged", videos: untagged });
      return byTag.filter((group) => group.videos.length > 0);
    }

    if (groupBy === "status") {
      return STATUS_OPTIONS.map((status) => ({
        key: status,
        label: workflowStatusLabel(status),
        videos: videos.filter((video) => video.workflowStatus === status),
      })).filter((group) => group.videos.length > 0);
    }

    return [{ key: "all", label: "", videos }];
  }, [groupBy, tags, videos]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-6 pt-4 pb-3">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") setParams({ search: search.trim() || null });
          }}
          onBlur={() => setParams({ search: search.trim() || null })}
          placeholder="Search videos…"
          aria-label="Search videos"
          className="h-8 w-56 text-sm"
        />

        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <TagIcon className="size-4" aria-hidden />
            Tags
            {selectedTagIds.size > 0 ? (
              <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">
                {selectedTagIds.size}
              </span>
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>Filter by tag</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {tags.length === 0 ? (
              <DropdownMenuItem disabled>No tags yet</DropdownMenuItem>
            ) : (
              tags.map((tag) => (
                <DropdownMenuCheckboxItem
                  key={tag.id}
                  checked={selectedTagIds.has(tag.id)}
                  onSelect={(event) => {
                    event.preventDefault();
                    toggleSetParam("tagIds", selectedTagIds, tag.id);
                  }}
                >
                  {tag.name}
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    {tag.videoCount}
                  </span>
                </DropdownMenuCheckboxItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <ListFilter className="size-4" aria-hidden />
            Status
            {selectedStatuses.size > 0 ? (
              <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">
                {selectedStatuses.size}
              </span>
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>Filter by status</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {STATUS_OPTIONS.map((status) => (
              <DropdownMenuCheckboxItem
                key={status}
                checked={selectedStatuses.has(status)}
                onSelect={(event) => {
                  event.preventDefault();
                  toggleSetParam("status", selectedStatuses, status);
                }}
              >
                {workflowStatusLabel(status)}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <Layers className="size-4" aria-hidden />
            {groupBy === "none" ? "No grouping" : groupBy === "tag" ? "By tag" : "By status"}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {(
              [
                ["none", "No grouping"],
                ["tag", "Group by tag"],
                ["status", "Group by status"],
              ] as const
            ).map(([value, label]) => (
              <DropdownMenuItem key={value} onSelect={() => setParams({ groupBy: value })}>
                <Check
                  className={cn("size-4", groupBy === value ? "opacity-100" : "opacity-0")}
                  aria-hidden
                />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <ArrowDownAZ className="size-4" aria-hidden />
            {SORT_LABELS[sort] ?? "Recently updated"}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {Object.entries(SORT_LABELS).map(([value, label]) => (
              <DropdownMenuItem key={value} onSelect={() => setParams({ sort: value })}>
                <Check
                  className={cn("size-4", sort === value ? "opacity-100" : "opacity-0")}
                  aria-hidden
                />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="flex-1" />

        {canCreate ? (
          <Button size="sm" onClick={onCreate}>
            <Plus aria-hidden />
            New video
          </Button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10">
        {videos.length === 0 ? (
          <EmptyState
            title="No videos here"
            description={
              selectedTagIds.size > 0 || selectedStatuses.size > 0 || search
                ? "No video matches these filters."
                : canCreate
                  ? "Upload your first video to start the review workflow."
                  : "Nothing has been shared with you in this project yet."
            }
            action={
              canCreate && !search && selectedTagIds.size === 0 ? (
                <Button onClick={onCreate}>
                  <Plus aria-hidden />
                  New video
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="flex flex-col gap-6">
            {groups.map((group) => (
              <section key={group.key}>
                {group.label ? (
                  <h3 className="mb-3 text-xs font-medium text-muted-foreground">
                    {group.label}
                    <span className="ml-1.5">{group.videos.length}</span>
                  </h3>
                ) : null}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(248px,1fr))] items-stretch gap-5">
                  {group.videos.map((video) => (
                    <VideoCard
                      key={`${group.key}-${video.id}`}
                      video={video}
                      tags={tags}
                      href={href(video)}
                      projectId={projectId}
                      viewerId={viewerId}
                      canEdit={canEditVideos}
                      canAdminister={canAdministerVideos}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
