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
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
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
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { CardActionList, type CardAction } from "@/components/workflow/card-actions";
import { VideoCard } from "@/components/workflow/video-card";
import { FolderCard } from "@/components/workflow/folder-card";
import { FolderDialog } from "@/components/workflow/folder-dialog";
import { MoveToDialog, type MoveSelection } from "@/components/workflow/move-to-dialog";
import { DeleteFolderDialog } from "@/components/workflow/delete-folder-dialog";
import { formatBytes, pluralize } from "@/lib/format";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { STORAGE_KEYS } from "@/lib/constants";
import { AppearanceMenu } from "@/components/workflow/appearance-menu";
import { DEFAULT_APPEARANCE, GRID_COLUMNS, normalizeAppearance } from "@/lib/board-appearance";
import { apiFetch, messageFor } from "@/lib/api-client";
import {
  isBoardDrag,
  readBoardDrag,
  writeBoardDrag,
  type BoardDragPayload,
} from "@/lib/board-drag";
import { EmptyState } from "@/components/common/empty-state";
import { workflowStatusLabel } from "@/components/workflow/workflow-status-badge";
import { AssetTableHeader } from "@/components/workflow/asset-columns";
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

const GROUP_LABEL: Record<string, string> = {
  script: "By script",
  none: "No grouping",
  tag: "By tag",
  status: "By status",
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
  canDeleteOwnDraft: boolean;
  canRate: boolean;
  canManageFolders: boolean;
  onCreate?: () => void;
  onUploadVersion?: (video: VideoSummaryDto) => void;
  /** Starts a new asset from an approved script. */
  onStartAsset?: (video: VideoSummaryDto) => void;
  onUploadAsset?: () => void;
}

export function ProjectVideosTab({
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
  canDeleteOwnDraft,
  canRate,
  canManageFolders,
  onCreate,
  onUploadVersion,
  onStartAsset,
  onUploadAsset,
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

  // A personal setting, so it follows the person rather than the link. The one
  // exception is flattening, which changes what is fetched and stays in the URL.
  const [storedAppearance, setStoredAppearance] = useLocalStorage<unknown>(
    STORAGE_KEYS.boardAppearance,
    DEFAULT_APPEARANCE,
  );
  const appearance = normalizeAppearance(storedAppearance);
  const flattenFolders = searchParams.get("flatten") === "1";
  const boardGridClass =
    appearance.layout === "list"
      ? "flex flex-col gap-1"
      : `grid gap-5 ${GRID_COLUMNS[appearance.cardSize]}`;

  const selectedTagIds = useMemo(
    () => new Set((searchParams.get("tagIds") ?? "").split(",").filter(Boolean)),
    [searchParams],
  );
  const selectedStatuses = useMemo(
    () => new Set((searchParams.get("status") ?? "").split(",").filter(Boolean)),
    [searchParams],
  );
  const sort = searchParams.get("sort") ?? "updated-desc";
  // Grouped by script unless asked otherwise. Every asset is made from one, so
  // that is the shape the work actually has: the words, and everything shot,
  // recorded or drawn from them, together.
  const groupBy = searchParams.get("groupBy") ?? "script";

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
    `/projects/${projectId}/videos/${video.id}`;

  const folderHref = (folderId: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (folderId) params.set("folderId", folderId);
    else params.delete("folderId");
    const query = params.toString();
    return query ? `?${query}` : "?";
  };

  // A view where one card can appear twice, or where what is on screen is not
  // what the folder holds. Selecting in either has no single meaning: filtering
  // reaches across folders, and grouping by tag lists a card once per tag it
  // carries. Grouping by script or by status does neither — each card has one
  // script and one status, so it appears exactly once and selection still means
  // what it says. This used to refuse every grouping, which turned off folders,
  // multi-select and drag-to-move for everybody the moment grouping by script
  // became the default.
  const isNarrowed =
    Boolean(searchParams.get("search")) ||
    selectedTagIds.size > 0 ||
    selectedStatuses.size > 0 ||
    groupBy === "tag";
  const selectable = canManageFolders && !isNarrowed;

  const selectedCount = selectedVideoIds.size + selectedFolderIds.size;
  const clearSelection = useCallback(() => {
    setSelectedVideoIds(new Set());
    setSelectedFolderIds(new Set());
  }, []);

  /**
   * What a drag carries.
   *
   * Dragging a card that is part of the selection takes the whole selection
   * with it, which is what someone who just ticked six boxes expects. Dragging
   * an unselected card takes only that one and leaves the selection alone.
   */
  function dragPayloadFor(kind: "video" | "folder", id: string, label: string): BoardDragPayload {
    const inSelection = kind === "video" ? selectedVideoIds.has(id) : selectedFolderIds.has(id);

    if (inSelection && selectedCount > 1) {
      return {
        videoIds: [...selectedVideoIds],
        folderIds: [...selectedFolderIds],
        label: `${selectedCount} ${pluralize(selectedCount, "item")}`,
        fromFolderId: currentFolderId,
      };
    }

    return {
      videoIds: kind === "video" ? [id] : [],
      folderIds: kind === "folder" ? [id] : [],
      label,
      fromFolderId: currentFolderId,
    };
  }

  async function dropInto(destinationFolderId: string | null, payload: BoardDragPayload) {
    // Dropping something back where it already is is a no-op, not a request.
    if (payload.fromFolderId === destinationFolderId) return;
    if (destinationFolderId && payload.folderIds.includes(destinationFolderId)) return;

    try {
      const result = await apiFetch<{ movedVideos: number; movedFolders: number }>(
        `/api/projects/${projectId}/move`,
        {
          method: "POST",
          body: {
            videoIds: payload.videoIds,
            folderIds: payload.folderIds,
            destinationFolderId: destinationFolderId ?? "root",
          },
        },
      );
      if (result.movedVideos + result.movedFolders === 0) return;
      const where = destinationFolderId
        ? (folderOptions.find((folder) => folder.id === destinationFolderId)?.name ?? "that folder")
        : "the top level";

      // Something that just left the screen is hard to find again, so the
      // confirmation carries the way back to it.
      toast.success(`Moved ${payload.label} to ${where}`, {
        action: {
          label: destinationFolderId ? "Go to folder" : "Go to top level",
          onClick: () => router.push(folderHref(destinationFolderId)),
        },
      });
      clearSelection();
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not move that"));
    }
  }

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

    if (groupBy === "script") {
      // A script and everything made from it. The script keys its own group, so
      // it heads the list of what came out of it rather than sitting apart.
      const order: string[] = [];
      const byScript = new Map<string, VideoSummaryDto[]>();
      for (const video of videos) {
        const key = video.scriptVideoId ?? video.id;
        if (!byScript.has(key)) {
          byScript.set(key, []);
          order.push(key);
        }
        byScript.get(key)!.push(video);
      }

      return order.map((key) => {
        const members = byScript.get(key)!;
        // Named after the script itself when it is on the board. It may not be:
        // a folder view can hold what was made from a script without holding
        // the script, and older assets record no script at all.
        const script = members.find((video) => video.id === key);
        return {
          key,
          label: script ? script.title : "Made elsewhere",
          videos: members,
        };
      });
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
          <Crumb
            label="All files"
            onOpen={() => router.push(folderHref(null))}
            onDropItems={(payload) => void dropInto(null, payload)}
            acceptsDrops={canManageFolders}
          />
          {folderBreadcrumb.map((crumb, index) => {
            const isLast = index === folderBreadcrumb.length - 1;
            return (
              <span key={crumb.id} className="flex items-center gap-1">
                <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
                <Crumb
                  label={crumb.name}
                  // The folder you are already in is where things already are.
                  isCurrent={isLast}
                  onOpen={() => router.push(folderHref(crumb.id))}
                  onDropItems={(payload) => void dropInto(crumb.id, payload)}
                  acceptsDrops={canManageFolders && !isLast}
                />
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
          placeholder="Search assets…"
          aria-label="Search assets"
          className="h-8 w-56 text-sm"
        />

        <AppearanceMenu
          appearance={appearance}
          onChange={(next) => setStoredAppearance({ ...appearance, ...next })}
          flattenFolders={flattenFolders}
          onFlattenChange={(next) => setParams({ flatten: next ? "1" : null })}
          canFlatten={folders.length > 0 || flattenFolders}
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
            {GROUP_LABEL[groupBy] ?? "Group by script"}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {(
              [
                ["script", "Group by script"],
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

      <BoardContextMenu
        canUpload={Boolean(onUploadAsset)}
        canManageFolders={canManageFolders}
        onUploadAsset={onUploadAsset}
        onNewFolder={() => setFolderDialog({ editing: null })}
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10">
          {videos.length === 0 && folders.length === 0 ? (
            <EmptyState
              title={currentFolderId ? "This folder is empty" : "Nothing here yet"}
              description={
                selectedTagIds.size > 0 || selectedStatuses.size > 0 || search
                  ? "Nothing matches these filters."
                  : canCreate
                    ? "Start with the script. Once it is approved, the video, audio and images go on the same card as later versions."
                    : "Nothing has been shared with you in this project yet."
              }
              action={
                canCreate && !search && selectedTagIds.size === 0 ? (
                  <Button onClick={onCreate}>
                    <Plus aria-hidden />
                    New asset
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="flex flex-col gap-6">
              {/* Once, above everything: the groups repeat but the headings do
                  not, and repeating them would push each group's first row
                  further from the last one above it. */}
              {appearance.layout === "list" ? <AssetTableHeader /> : null}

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
                  <div className={cn("items-stretch pt-3", boardGridClass)}>
                    {folders.map((folder) => (
                      <FolderCard
                        isList={appearance.layout === "list"}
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
                        onDragStart={(dataTransfer) =>
                          writeBoardDrag(
                            dataTransfer,
                            dragPayloadFor("folder", folder.id, folder.name),
                          )
                        }
                        onDropItems={(payload) => void dropInto(folder.id, payload)}
                        selectedCount={selectedCount}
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
                      // A script group is named after a piece of work; a tag or
                      // a status group is named after a category. The first
                      // reads as a heading, the second as a label, and they had
                      // been sharing the smaller of the two.
                      <h3
                        className={cn(
                          "mb-3 flex min-w-0 items-baseline gap-2",
                          groupBy === "script"
                            ? "text-base font-semibold text-foreground"
                            : "text-xs font-medium text-muted-foreground",
                        )}
                      >
                        <span className="truncate">{group.label}</span>
                        <span
                          className={cn(
                            "shrink-0 font-normal",
                            groupBy === "script" && "text-sm text-muted-foreground",
                          )}
                        >
                          {group.videos.length}
                        </span>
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
                    <div className={cn("items-stretch", boardGridClass)}>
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
                          canDeleteOwnDraft={canDeleteOwnDraft}
                          canRate={canRate}
                          canManageFolders={canManageFolders}
                          selected={selectedVideoIds.has(video.id)}
                          selectable={selectable}
                          onSelectedChange={(on) =>
                            toggleId(selectedVideoIds, setSelectedVideoIds, video.id, on)
                          }
                          onMove={() =>
                            setMoving({ videoIds: [video.id], folderIds: [], label: video.title })
                          }
                          onDragStart={(dataTransfer) =>
                            writeBoardDrag(
                              dataTransfer,
                              dragPayloadFor("video", video.id, video.title),
                            )
                          }
                          selectedCount={selectedCount}
                          appearance={appearance}
                          onUploadVersion={
                            onUploadVersion ? () => onUploadVersion(video) : undefined
                          }
                          onStartAsset={onStartAsset ? () => onStartAsset(video) : undefined}
                        />
                      ))}
                    </div>
                  </section>
                ))}
            </div>
          )}
        </div>
      </BoardContextMenu>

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
 * The right-click menu for the board itself.
 *
 * Only wraps the empty area: right-clicking a card has to keep giving that
 * card's menu, so the card stops the event before it reaches here.
 */
function BoardContextMenu({
  canUpload,
  canManageFolders,
  onUploadAsset,
  onNewFolder,
  children,
}: {
  canUpload: boolean;
  canManageFolders: boolean;
  onUploadAsset?: () => void;
  onNewFolder: () => void;
  children: React.ReactNode;
}) {
  const actions: CardAction[] = [
    ...(canUpload
      ? ([
          { key: "upload", label: "Upload asset", icon: Upload, onSelect: () => onUploadAsset?.() },
        ] as CardAction[])
      : []),
    ...(canManageFolders
      ? ([
          {
            key: "new-folder",
            label: "New folder",
            icon: FolderPlus,
            separatorBefore: true,
            onSelect: onNewFolder,
          },
        ] as CardAction[])
      : []),
  ];

  if (actions.length === 0) return <>{children}</>;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <CardActionList actions={actions} surface="context" />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * One step of the folder path, and a place to drop things.
 *
 * Dragging onto a crumb is the only way out of a folder: every other target on
 * the board is somewhere further in.
 */
function Crumb({
  label,
  isCurrent,
  onOpen,
  onDropItems,
  acceptsDrops,
}: {
  label: string;
  isCurrent?: boolean;
  onOpen: () => void;
  onDropItems: (payload: BoardDragPayload) => void;
  acceptsDrops: boolean;
}) {
  const [isOver, setIsOver] = useState(false);

  if (isCurrent && !acceptsDrops) {
    return (
      <span className="px-1 font-medium" aria-current="page">
        {label}
      </span>
    );
  }

  const canAccept = (event: React.DragEvent) => acceptsDrops && isBoardDrag(event);

  return (
    <button
      type="button"
      onClick={onOpen}
      onDragOver={(event) => {
        if (!canAccept(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setIsOver(true);
      }}
      onDragLeave={() => setIsOver(false)}
      onDrop={(event) => {
        if (!canAccept(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setIsOver(false);
        const payload = readBoardDrag(event.dataTransfer);
        if (payload) onDropItems(payload);
      }}
      className={cn(
        "rounded px-1 text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        isOver && "bg-panel-elevated text-foreground ring-2 ring-primary",
      )}
    >
      {label}
    </button>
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
