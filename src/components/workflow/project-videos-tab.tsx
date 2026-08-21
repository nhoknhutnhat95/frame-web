"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDownAZ,
  Check,
  ChevronRight,
  FolderPlus,
  Layers,
  ListFilter,
  MoveRight,
  Plus,
  Tag as TagIcon,
  X,
} from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { VideoCard } from "@/components/workflow/video-card";
import { FolderCard } from "@/components/workflow/folder-card";
import { FolderDialog } from "@/components/workflow/folder-dialog";
import { MoveToDialog, type MoveSelection } from "@/components/workflow/move-to-dialog";
import { DeleteFolderDialog } from "@/components/workflow/delete-folder-dialog";
import { formatBytes, pluralize } from "@/lib/format";
import { EmptyState } from "@/components/common/empty-state";
import { workflowStatusLabel } from "@/components/workflow/workflow-status-badge";
import { cn } from "@/lib/utils";
import type {
  FolderCrumbDto,
  FolderOptionDto,
  FolderSummaryDto,
  TagSummaryDto,
  VideoSummaryDto,
  WorkflowStatusDto,
} from "@/types/workflow-dto";

/**
 * The Videos tab.
 *
 * Filter, sort and grouping all live in the URL, so a filtered view can be
 * copied to a colleague and opens the same way. Grouping by tag deliberately
 * shows a video under each of its tags: the same record, listed where a person
 * would look for it.
 *
 * Which folder you are standing in is a URL parameter too, and searching or
 * filtering steps out of it: a person looking for a file by name wants it
 * found wherever it was filed, not hidden by where they happened to be.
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
  folders: FolderSummaryDto[];
  folderBreadcrumb: FolderCrumbDto[];
  /** Every folder in the project, for the move picker. */
  folderOptions: FolderOptionDto[];
  currentFolderId: string | null;
  tags: TagSummaryDto[];
  viewerId: string | null;
  canCreate: boolean;
  canEditVideos: boolean;
  canAdministerVideos: boolean;
  canManageFolders: boolean;
  onCreate?: () => void;
}

export function ProjectVideosTab({
  workspaceSlug,
  projectId,
  videos,
  folders,
  folderBreadcrumb,
  folderOptions,
  currentFolderId,
  tags,
  viewerId,
  canCreate,
  canEditVideos,
  canAdministerVideos,
  canManageFolders,
  onCreate,
}: ProjectVideosTabProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(searchParams.get("search") ?? "");
  const [selectedVideoIds, setSelectedVideoIds] = useState<Set<string>>(new Set());
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set());
  const [folderDialog, setFolderDialog] = useState<{ editing: FolderSummaryDto | null } | null>(
    null,
  );
  const [moving, setMoving] = useState<MoveSelection | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<FolderSummaryDto | null>(null);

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

  const folderHref = (folderId: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (folderId) params.set("folderId", folderId);
    else params.delete("folderId");
    const query = params.toString();
    return query ? `?${query}` : "?";
  };

  // Filtering or grouping reaches across folders, so a selection made in that
  // view has no single place to move out of. Rather than move things somewhere
  // the person cannot see, selection turns itself off.
  const isNarrowed =
    Boolean(searchParams.get("search")) ||
    selectedTagIds.size > 0 ||
    selectedStatuses.size > 0 ||
    groupBy !== "none";
  const selectable = canManageFolders && !isNarrowed;

  const selectedCount = selectedVideoIds.size + selectedFolderIds.size;
  const clearSelection = useCallback(() => {
    setSelectedVideoIds(new Set());
    setSelectedFolderIds(new Set());
  }, []);

  function toggleId(set: Set<string>, apply: (next: Set<string>) => void, id: string, on: boolean) {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    apply(next);
  }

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
      {folderBreadcrumb.length > 0 && !isNarrowed ? (
        <nav
          aria-label="Folder path"
          className="flex flex-wrap items-center gap-1 px-6 pt-4 text-sm"
        >
          <button
            type="button"
            onClick={() => router.push(folderHref(null))}
            className="rounded px-1 text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            All files
          </button>
          {folderBreadcrumb.map((crumb, index) => {
            const isLast = index === folderBreadcrumb.length - 1;
            return (
              <span key={crumb.id} className="flex items-center gap-1">
                <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
                {isLast ? (
                  <span className="px-1 font-medium" aria-current="page">
                    {crumb.name}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => router.push(folderHref(crumb.id))}
                    className="rounded px-1 text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {crumb.name}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
      ) : null}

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

        {canManageFolders && !isNarrowed ? (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => setFolderDialog({ editing: null })}
          >
            <FolderPlus aria-hidden />
            New folder
          </Button>
        ) : null}
      </div>

      {selectedCount > 0 ? (
        <div className="mx-6 mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-panel-elevated px-3 py-2 text-sm">
          <span className="font-medium">
            {selectedCount} {pluralize(selectedCount, "item")} selected
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setMoving({
                videoIds: [...selectedVideoIds],
                folderIds: [...selectedFolderIds],
                label: `${selectedCount} ${pluralize(selectedCount, "item")}`,
              })
            }
          >
            <MoveRight aria-hidden />
            Move to…
          </Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={clearSelection}>
            <X aria-hidden />
            Clear
          </Button>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10">
        {videos.length === 0 && folders.length === 0 ? (
          <EmptyState
            title={currentFolderId ? "This folder is empty" : "No videos here"}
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
            {folders.length > 0 ? (
              <section className="pt-4">
                <SectionHeading
                  label={`${folders.length} ${pluralize(folders.length, "Folder")}`}
                  byteSize={folders.reduce((sum, folder) => sum + folder.byteSize, 0)}
                  selectable={selectable}
                  allSelected={
                    folders.length > 0 && folders.every((f) => selectedFolderIds.has(f.id))
                  }
                  onToggleAll={(on) =>
                    setSelectedFolderIds(on ? new Set(folders.map((f) => f.id)) : new Set())
                  }
                />
                <div className="grid grid-cols-[repeat(auto-fill,minmax(212px,1fr))] items-stretch gap-5">
                  {folders.map((folder) => (
                    <FolderCard
                      key={folder.id}
                      folder={folder}
                      href={folderHref(folder.id)}
                      selected={selectedFolderIds.has(folder.id)}
                      selectable={selectable}
                      onSelectedChange={(on) =>
                        toggleId(selectedFolderIds, setSelectedFolderIds, folder.id, on)
                      }
                      canManage={canManageFolders}
                      onRename={() => setFolderDialog({ editing: folder })}
                      onMove={() =>
                        setMoving({ videoIds: [], folderIds: [folder.id], label: folder.name })
                      }
                      onDelete={() => setDeletingFolder(folder)}
                    />
                  ))}
                </div>
              </section>
            ) : null}

            {groups
              .filter((group) => group.videos.length > 0 || folders.length === 0)
              .map((group) => (
                <section key={group.key} className="pt-4">
                  {group.label ? (
                    <h3 className="mb-3 text-xs font-medium text-muted-foreground">
                      {group.label}
                      <span className="ml-1.5">{group.videos.length}</span>
                    </h3>
                  ) : (
                    <SectionHeading
                      label={`${group.videos.length} ${pluralize(group.videos.length, "Asset")}`}
                      byteSize={group.videos.reduce((sum, video) => sum + video.byteSize, 0)}
                      selectable={selectable}
                      allSelected={
                        group.videos.length > 0 &&
                        group.videos.every((video) => selectedVideoIds.has(video.id))
                      }
                      onToggleAll={(on) =>
                        setSelectedVideoIds(
                          on ? new Set(group.videos.map((video) => video.id)) : new Set(),
                        )
                      }
                    />
                  )}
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
                        canManageFolders={canManageFolders}
                        selected={selectedVideoIds.has(video.id)}
                        selectable={selectable}
                        onSelectedChange={(on) =>
                          toggleId(selectedVideoIds, setSelectedVideoIds, video.id, on)
                        }
                        onMove={() =>
                          setMoving({ videoIds: [video.id], folderIds: [], label: video.title })
                        }
                      />
                    ))}
                  </div>
                </section>
              ))}
          </div>
        )}
      </div>

      {folderDialog != null ? (
        <FolderDialog
          onOpenChange={(open) => !open && setFolderDialog(null)}
          projectId={projectId}
          parentFolderId={currentFolderId}
          editing={folderDialog.editing}
        />
      ) : null}

      <MoveToDialog
        open={moving != null}
        onOpenChange={(open) => {
          if (!open) {
            setMoving(null);
            clearSelection();
          }
        }}
        projectId={projectId}
        folders={folderOptions}
        selection={moving}
        currentFolderId={currentFolderId}
      />

      <DeleteFolderDialog
        folder={deletingFolder}
        projectId={projectId}
        onOpenChange={(open) => !open && setDeletingFolder(null)}
      />
    </div>
  );
}

/**
 * A section header that also selects everything under it.
 *
 * The count and the size come from what is rendered, so they never claim more
 * than the viewer can actually see.
 */
function SectionHeading({
  label,
  byteSize,
  selectable,
  allSelected,
  onToggleAll,
}: {
  label: string;
  byteSize: number;
  selectable: boolean;
  allSelected: boolean;
  onToggleAll: (on: boolean) => void;
}) {
  return (
    <div className="mb-3 flex items-center gap-2">
      {selectable ? (
        <Checkbox
          checked={allSelected}
          onCheckedChange={(next) => onToggleAll(next === true)}
          aria-label={`Select all ${label.toLowerCase()}`}
        />
      ) : null}
      <h3 className="text-xs font-medium text-muted-foreground">
        {label}
        {byteSize > 0 ? ` • ${formatBytes(byteSize)}` : ""}
      </h3>
    </div>
  );
}
