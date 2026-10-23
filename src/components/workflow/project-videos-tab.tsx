"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDownAZ,
  Check,
  ChevronRight,
  FolderPlus,
  Layers,
  Link2,
  ListFilter,
  Plus,
  Tag as TagIcon,
  Upload,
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
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { CardActionList, type CardAction } from "@/components/workflow/card-actions";
import { VideoCard } from "@/components/workflow/video-card";
import { FolderCard } from "@/components/workflow/folder-card";
import { FolderDialog } from "@/components/workflow/folder-dialog";
import { LinkDialog } from "@/components/workflow/link-dialog";
import { MoveToDialog, type MoveSelection } from "@/components/workflow/move-to-dialog";
import { DeleteFolderDialog } from "@/components/workflow/delete-folder-dialog";
import { formatBytes } from "@/lib/format";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { DEFAULT_ASSET_SORT, STORAGE_KEYS } from "@/lib/constants";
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
  "updated-desc": "Sửa gần nhất",
  "updated-asc": "Sửa lâu nhất",
  "name-asc": "Tên A–Z",
  "name-desc": "Tên Z–A",
  "created-desc": "Mới nhất trước",
  "created-asc": "Cũ nhất trước",
};

/** One run of cards under a heading. */
interface BoardGroup {
  key: string;
  label: string;
  videos: VideoSummaryDto[];
  /**
   * Named after a kind of thing rather than a piece of work. Only grouping by
   * script mixes the two — a script's title beside "Không gắn kịch bản" — and
   * they read differently: a name as a heading, a category as a label.
   */
  isCategory?: boolean;
}

const GROUP_LABEL: Record<string, string> = {
  script: "Theo kịch bản",
  none: "Không nhóm",
  tag: "Theo thẻ",
  status: "Theo trạng thái",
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
  /** Filing under a tag, which everybody in the project may do. */
  canAssignTags: boolean;
  onCreate?: () => void;
  onUploadVersion?: (video: VideoSummaryDto) => void;
  /** Starts a new asset from a script. */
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
  canAssignTags,
  onCreate,
  onUploadVersion,
  onStartAsset,
  onUploadAsset,
}: ProjectVideosTabProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(searchParams.get("search") ?? "");
  const [isAddingLink, setIsAddingLink] = useState(false);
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
  // A→Z unless the URL says otherwise, and the same default the API applies to
  // an unsorted request — see `DEFAULT_ASSET_SORT`.
  const sort = searchParams.get("sort") ?? DEFAULT_ASSET_SORT;
  // Not grouped unless asked (D151). Work no longer has to start from a script,
  // so grouping by one put most boards under a single "Không gắn kịch bản"
  // heading that told nobody anything. Grouping by script is still in the menu
  // for projects that keep their work with its words.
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

  const href = (video: VideoSummaryDto) => `/projects/${projectId}/videos/${video.id}`;

  const folderHref = (folderId: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (folderId) params.set("folderId", folderId);
    else params.delete("folderId");
    const query = params.toString();
    return query ? `?${query}` : "?";
  };

  // A view where one card can appear twice, or where what is on screen is not
  // what the folder holds: filtering reaches across folders, and grouping by
  // tag lists a card once per tag it carries. The folder controls are hidden
  // there, because there is no single “here” for a new folder to go in or for
  // the path to point at. Grouping by script, status or pace does neither — a
  // card has one of each, so it appears exactly once and the folder shown is
  // still the folder it is in.
  const isNarrowed =
    Boolean(searchParams.get("search")) ||
    selectedTagIds.size > 0 ||
    selectedStatuses.size > 0 ||
    groupBy === "tag";

  /** What a drag carries: the one card or folder it started from. */
  function dragPayloadFor(kind: "video" | "folder", id: string, label: string): BoardDragPayload {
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
        ? (folderOptions.find((folder) => folder.id === destinationFolderId)?.name ?? "thư mục đó")
        : "thư mục gốc";

      // Something that just left the screen is hard to find again, so the
      // confirmation carries the way back to it.
      toast.success(`Đã chuyển ${payload.label} tới ${where}`, {
        action: {
          label: destinationFolderId ? "Tới thư mục" : "Tới thư mục gốc",
          onClick: () => router.push(folderHref(destinationFolderId)),
        },
      });
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không chuyển được"));
    }
  }

  const groups = useMemo((): BoardGroup[] => {
    if (groupBy === "tag") {
      const byTag: Array<{ key: string; label: string; videos: VideoSummaryDto[] }> = tags.map(
        (tag) => ({
          key: tag.id,
          label: tag.name,
          videos: videos.filter((video) => video.tagIds.includes(tag.id)),
        }),
      );
      const untagged = videos.filter((video) => video.tagIds.length === 0);
      if (untagged.length > 0)
        byTag.push({ key: "untagged", label: "Chưa gắn thẻ", videos: untagged });
      return byTag.filter((group) => group.videos.length > 0);
    }

    if (groupBy === "status") {
      const byStatus: BoardGroup[] = STATUS_OPTIONS.map((status) => ({
        key: status,
        label: workflowStatusLabel(status),
        videos: videos.filter((video) => video.workflowStatus === status),
      })).filter((group) => group.videos.length > 0);
      // A link has no review to be at a stage of. Left out, it would vanish from
      // the board the moment the board was grouped this way (D154).
      const links = videos.filter((video) => video.link != null);
      if (links.length > 0) {
        byStatus.push({ key: "links", label: "Link", videos: links, isCategory: true });
      }
      return byStatus;
    }

    if (groupBy === "script") {
      // A script and everything made from it. The script keys its own group, so
      // it heads the list of what came out of it rather than sitting apart.
      //
      // What was made from no script shares one group. Keyed on itself, as it
      // was when every asset had a script, each of those headed a group of one
      // named after itself — a heading over every card on a board of footage.
      const order: string[] = [];
      const byScript = new Map<string, VideoSummaryDto[]>();
      const unscripted: VideoSummaryDto[] = [];
      for (const video of videos) {
        const key = video.scriptVideoId ?? (video.kind === "script" ? video.id : null);
        if (key == null) {
          unscripted.push(video);
          continue;
        }
        if (!byScript.has(key)) {
          byScript.set(key, []);
          order.push(key);
        }
        byScript.get(key)!.push(video);
      }

      const grouped: BoardGroup[] = order.map((key) => {
        const members = byScript.get(key)!;
        // Named after the script itself when it is on the board. It may not be:
        // a folder view can hold what was made from a script without holding
        // the script. Then the heading is a category, not a name.
        const script = members.find((video) => video.id === key);
        return script
          ? { key, label: script.title, videos: members }
          : { key, label: "Làm ở nơi khác", videos: members, isCategory: true };
      });
      // Last, as "Chưa gắn thẻ" is when grouping by tag: the named work first.
      if (unscripted.length > 0) {
        grouped.push({
          key: "no-script",
          label: "Không gắn kịch bản",
          videos: unscripted,
          isCategory: true,
        });
      }
      return grouped;
    }

    return [{ key: "all", label: "", videos }];
  }, [groupBy, tags, videos]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {folderBreadcrumb.length > 0 && !isNarrowed ? (
        <nav
          aria-label="Đường dẫn thư mục"
          className="flex flex-wrap items-center gap-1 px-6 pt-4 text-sm"
        >
          <Crumb
            label="Tất cả tệp"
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
          placeholder="Tìm nội dung…"
          aria-label="Tìm nội dung"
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
            Thẻ
            {selectedTagIds.size > 0 ? (
              <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">
                {selectedTagIds.size}
              </span>
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>Lọc theo thẻ</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {tags.length === 0 ? (
              <DropdownMenuItem disabled>Chưa có thẻ nào</DropdownMenuItem>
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
            Trạng thái
            {selectedStatuses.size > 0 ? (
              <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">
                {selectedStatuses.size}
              </span>
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>Lọc theo trạng thái</DropdownMenuLabel>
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
            {GROUP_LABEL[groupBy] ?? GROUP_LABEL.none}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {(
              [
                ["none", "Không nhóm"],
                ["script", "Nhóm theo kịch bản"],
                ["tag", "Nhóm theo thẻ"],
                ["status", "Nhóm theo trạng thái"],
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
            {/* A sort the URL names but this menu does not offer is one the
                server has already fallen back on, so the label says what the
                board is actually in rather than what was asked for. */}
            {SORT_LABELS[sort] ?? SORT_LABELS[DEFAULT_ASSET_SORT]}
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
            Thư mục mới
          </Button>
        ) : null}
      </div>

      <BoardContextMenu
        canUpload={Boolean(onUploadAsset)}
        canAddLink={canCreate}
        canManageFolders={canManageFolders}
        onUploadAsset={onUploadAsset}
        onNewLink={() => setIsAddingLink(true)}
        onNewFolder={() => setFolderDialog({ editing: null })}
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10">
          {videos.length === 0 && folders.length === 0 ? (
            <EmptyState
              title={currentFolderId ? "Thư mục này trống" : "Chưa có gì ở đây"}
              description={
                selectedTagIds.size > 0 || selectedStatuses.size > 0 || search
                  ? "Không có gì khớp với bộ lọc này."
                  : canCreate
                    ? "Tải lên kịch bản, video, âm thanh hay hình ảnh. Thứ gì làm ra từ một kịch bản thì gắn vào kịch bản đó để chúng nằm cạnh nhau."
                    : "Chưa có gì được chia sẻ với bạn trong dự án này."
              }
              action={
                canCreate && !search && selectedTagIds.size === 0 ? (
                  <Button onClick={onCreate}>
                    <Plus aria-hidden />
                    Nội dung mới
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
                    label={`${folders.length} thư mục`}
                    byteSize={folders.reduce((sum, folder) => sum + folder.byteSize, 0)}
                  />
                  <div className={cn("items-stretch pt-3", boardGridClass)}>
                    {folders.map((folder) => (
                      <FolderCard
                        isList={appearance.layout === "list"}
                        key={folder.id}
                        folder={folder}
                        href={folderHref(folder.id)}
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
                      // a status group is named after a category, and so is
                      // the group of what came from no script. The first
                      // reads as a heading, the second as a label, and they had
                      // been sharing the smaller of the two.
                      <h3
                        className={cn(
                          "mb-3 flex min-w-0 items-baseline gap-2",
                          groupBy === "script" && !group.isCategory
                            ? "text-base font-semibold text-foreground"
                            : "text-xs font-medium text-muted-foreground",
                        )}
                      >
                        <span className="truncate">{group.label}</span>
                        <span
                          className={cn(
                            "shrink-0 font-normal",
                            groupBy === "script" &&
                              !group.isCategory &&
                              "text-sm text-muted-foreground",
                          )}
                        >
                          {group.videos.length}
                        </span>
                      </h3>
                    ) : (
                      <SectionHeading
                        label={`${group.videos.length} nội dung`}
                        byteSize={group.videos.reduce((sum, video) => sum + video.byteSize, 0)}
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
                          canAssignTags={canAssignTags}
                          onMove={() =>
                            setMoving({ videoIds: [video.id], folderIds: [], label: video.title })
                          }
                          onDragStart={(dataTransfer) =>
                            writeBoardDrag(
                              dataTransfer,
                              dragPayloadFor("video", video.id, video.title),
                            )
                          }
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

      {isAddingLink ? (
        <LinkDialog
          onOpenChange={(open) => !open && setIsAddingLink(false)}
          projectId={projectId}
          folderId={currentFolderId}
          editing={null}
        />
      ) : null}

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
        onOpenChange={(open) => !open && setMoving(null)}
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
  canAddLink,
  canManageFolders,
  onUploadAsset,
  onNewLink,
  onNewFolder,
  children,
}: {
  canUpload: boolean;
  canAddLink: boolean;
  canManageFolders: boolean;
  onUploadAsset?: () => void;
  onNewLink: () => void;
  onNewFolder: () => void;
  children: React.ReactNode;
}) {
  const actions: CardAction[] = [
    ...(canUpload
      ? ([
          {
            key: "upload",
            label: "Tải nội dung lên",
            icon: Upload,
            onSelect: () => onUploadAsset?.(),
          },
        ] as CardAction[])
      : []),
    // A script kept somewhere else, as a card that opens it (D154).
    ...(canAddLink
      ? ([
          {
            key: "new-link",
            label: "Link kịch bản…",
            icon: Link2,
            onSelect: onNewLink,
          },
        ] as CardAction[])
      : []),
    ...(canManageFolders
      ? ([
          {
            key: "new-folder",
            label: "Thư mục mới",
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
 * What a section holds, above it.
 *
 * The count and the size come from what is rendered, so they never claim more
 * than the viewer can actually see.
 */
function SectionHeading({ label, byteSize }: { label: string; byteSize: number }) {
  return (
    <h3 className="mb-3 text-xs font-medium text-muted-foreground">
      {label}
      {byteSize > 0 ? ` • ${formatBytes(byteSize)}` : ""}
    </h3>
  );
}
