"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronRight, CloudUpload, Film, LayoutGrid, List, Upload } from "lucide-react";
import { useDropzone } from "react-dropzone";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AssetCard } from "@/components/assets/asset-card";
import { AssetListRow } from "@/components/assets/asset-list-row";
import { RenameAssetDialog, DeleteAssetDialog } from "@/components/assets/asset-dialogs";
import { EmptyState } from "@/components/common/empty-state";
import { LoadMore } from "@/components/common/load-more";
import { UploadQueuePanel, useUploadQueue } from "@/components/upload/upload-queue";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { apiFetch, messageFor } from "@/lib/api-client";
import { STORAGE_KEYS } from "@/lib/constants";
import { pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AssetDto, ProjectDto, WorkspaceDto } from "@/types/dto";

type ViewMode = "grid" | "list";

const ACCEPT = { "video/mp4": [".mp4"], "video/webm": [".webm"] };

interface ProjectWorkspaceProps {
  workspace: WorkspaceDto;
  project: ProjectDto;
  assets: AssetDto[];
  nextCursor: string | null;
  canUpload: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export function ProjectWorkspace({
  workspace,
  project,
  assets: initialAssets,
  nextCursor: initialCursor,
  canUpload,
  canEdit,
  canDelete,
}: ProjectWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [view, setView] = useLocalStorage<ViewMode>(STORAGE_KEYS.projectView, "grid");

  // Pages loaded on top of the server-rendered first page.
  const [extraAssets, setExtraAssets] = useState<AssetDto[]>([]);
  const [cursor, setCursor] = useState(initialCursor);
  const [serverCursor, setServerCursor] = useState(initialCursor);

  // A new first page from the server invalidates anything already paged in.
  if (serverCursor !== initialCursor) {
    setServerCursor(initialCursor);
    setExtraAssets([]);
    setCursor(initialCursor);
  }

  const assets = extraAssets.length > 0 ? [...initialAssets, ...extraAssets] : initialAssets;

  const [renaming, setRenaming] = useState<AssetDto | null>(null);
  const [deleting, setDeleting] = useState<AssetDto | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const queue = useUploadQueue({ projectId: project.id });

  const onDrop = useCallback(
    (accepted: File[], rejected: readonly { file: File }[]) => {
      if (rejected.length > 0) {
        toast.error(
          `${rejected.length} file${rejected.length === 1 ? "" : "s"} skipped. Only MP4 and WebM video can be uploaded.`,
        );
      }
      if (accepted.length > 0) queue.enqueue(accepted);
    },
    [queue],
  );

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop,
    accept: ACCEPT,
    noClick: true,
    noKeyboard: true,
    disabled: !canUpload,
  });

  // The rail's upload action routes here with ?upload=1 to open the picker.
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (autoOpenedRef.current) return;
    if (searchParams.get("upload") !== "1" || !canUpload) return;
    autoOpenedRef.current = true;
    open();
    router.replace(`/w/${workspace.slug}/projects/${project.id}`, { scroll: false });
  }, [searchParams, canUpload, open, router, workspace.slug, project.id]);

  // While anything is still processing, poll so cards flip to ready on their own.
  const hasPending = assets.some((asset) =>
    ["uploading", "assembling", "processing"].includes(asset.status),
  );
  useEffect(() => {
    if (!hasPending) return;
    const timer = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(timer);
  }, [hasPending, router]);

  async function handleRename(displayName: string) {
    if (!renaming) return;
    setIsSaving(true);
    try {
      await apiFetch<AssetDto>(`/api/assets/${renaming.id}`, {
        method: "PATCH",
        body: { displayName },
      });
      toast.success("Video renamed");
      setRenaming(null);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not rename the video"));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleting) return;
    setIsSaving(true);
    try {
      await apiFetch<void>(`/api/assets/${deleting.id}`, { method: "DELETE" });
      toast.success("Video deleted");
      setDeleting(null);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not delete the video"));
    } finally {
      setIsSaving(false);
    }
  }

  const assetActions = {
    onRename: setRenaming,
    onDelete: setDeleting,
    canEdit,
    canDelete,
  };

  const hrefFor = (asset: AssetDto) =>
    `/w/${workspace.slug}/projects/${project.id}/assets/${asset.id}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col" {...getRootProps()}>
      <input {...getInputProps()} data-testid="upload-input" />

      <header className="border-border flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
          <Link
            href={`/w/${workspace.slug}`}
            className="text-muted-foreground hover:text-foreground truncate transition-colors duration-150"
          >
            {workspace.name}
          </Link>
          <ChevronRight className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
          <span className="truncate font-medium" aria-current="page">
            {project.name}
          </span>
        </nav>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-6 pb-4">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{project.name}</h1>
          <span className="text-muted-foreground text-sm">
            {assets.length} {pluralize(assets.length, "video")}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="View mode"
            className="bg-panel border-border flex items-center rounded-lg border p-0.5"
          >
            {(
              [
                ["grid", LayoutGrid, "Grid view"],
                ["list", List, "List view"],
              ] as const
            ).map(([mode, Icon, label]) => (
              <Tooltip key={mode}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setView(mode)}
                    aria-pressed={view === mode}
                    aria-label={label}
                    className={cn(
                      "flex size-7 items-center justify-center rounded-md transition-colors duration-150",
                      "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                      view === mode
                        ? "bg-panel-elevated text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="size-4" aria-hidden />
                  </button>
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
              </Tooltip>
            ))}
          </div>

          {canUpload ? (
            <Button size="sm" onClick={open}>
              <Upload aria-hidden />
              Upload
            </Button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10">
        {assets.length === 0 ? (
          canUpload ? (
            <button
              type="button"
              onClick={open}
              className="border-border hover:border-border-strong hover:bg-panel focus-visible:ring-ring flex w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed py-20 transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none"
            >
              <span className="bg-panel-elevated flex size-12 items-center justify-center rounded-xl">
                <CloudUpload className="text-muted-foreground size-5" aria-hidden />
              </span>
              <span className="text-base font-medium">Upload your first video</span>
              <span className="text-muted-foreground max-w-sm text-center text-sm">
                Drag and drop MP4 or WebM files here, or click to browse. Large files upload in
                chunks and can be resumed.
              </span>
            </button>
          ) : (
            <EmptyState
              icon={Film}
              title="No videos yet"
              description="Nobody has uploaded a video to this project."
            />
          )
        ) : view === "grid" ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-5">
            {assets.map((asset) => (
              <AssetCard key={asset.id} asset={asset} href={hrefFor(asset)} {...assetActions} />
            ))}
          </div>
        ) : (
          <div className="border-border divide-border overflow-hidden rounded-xl border divide-y">
            {assets.map((asset) => (
              <AssetListRow key={asset.id} asset={asset} href={hrefFor(asset)} {...assetActions} />
            ))}
          </div>
        )}

        <LoadMore<AssetDto>
          endpoint={`/api/projects/${project.id}/assets`}
          cursor={cursor}
          label="Load more videos"
          onLoaded={(items, next) => {
            setExtraAssets((current) => [...current, ...items]);
            setCursor(next);
          }}
        />
      </div>

      {isDragActive && canUpload ? (
        <div className="bg-background/80 pointer-events-none fixed inset-0 z-50 flex items-center justify-center backdrop-blur-sm">
          <div className="border-primary bg-panel flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-16 py-12">
            <CloudUpload className="text-primary size-8" aria-hidden />
            <p className="text-lg font-medium">Drop to upload</p>
            <p className="text-muted-foreground text-sm">MP4 and WebM video</p>
          </div>
        </div>
      ) : null}

      <UploadQueuePanel
        items={queue.items}
        onCancel={queue.cancel}
        onRetry={queue.retry}
        onDismiss={queue.dismiss}
        onClearFinished={queue.clearFinished}
      />

      <RenameAssetDialog
        asset={renaming}
        onOpenChange={(open) => {
          if (!open) setRenaming(null);
        }}
        isSaving={isSaving}
        onSubmit={handleRename}
      />
      <DeleteAssetDialog
        asset={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        isDeleting={isSaving}
        onConfirm={handleDelete}
      />
    </div>
  );
}
