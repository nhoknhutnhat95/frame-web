"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, Folder, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiFetch, messageFor } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { FolderOptionDto } from "@/types/workflow-dto";

/**
 * Picks a destination folder for a selection.
 *
 * A dialog rather than a submenu, because the same control has to serve one
 * right-clicked card and a selection of twelve, and because a folder tree of
 * any depth is easier to read as a list than as menus opening sideways.
 */

export interface MoveSelection {
  videoIds: string[];
  folderIds: string[];
  /** What the confirmation says, e.g. `"Full Spot.mp4"` or `3 items`. */
  label: string;
}

export function MoveToDialog({
  open,
  onOpenChange,
  projectId,
  folders,
  selection,
  currentFolderId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  folders: FolderOptionDto[];
  selection: MoveSelection | null;
  currentFolderId: string | null;
}) {
  const router = useRouter();
  const [destination, setDestination] = useState<string | null>(currentFolderId);
  const [isBusy, setIsBusy] = useState(false);

  // A folder cannot be moved into itself or into anything it contains, and
  // offering those only to refuse them later is a worse way to say so.
  const moving = new Set(selection?.folderIds ?? []);
  const options = folders.filter(
    (folder) => !moving.has(folder.id) && !folder.ancestorIds.some((id) => moving.has(id)),
  );

  async function move() {
    if (!selection) return;
    setIsBusy(true);
    try {
      const result = await apiFetch<{ movedVideos: number; movedFolders: number }>(
        `/api/projects/${projectId}/move`,
        {
          method: "POST",
          body: {
            videoIds: selection.videoIds,
            folderIds: selection.folderIds,
            destinationFolderId: destination ?? "root",
          },
        },
      );
      const where = destination
        ? (folders.find((folder) => folder.id === destination)?.name ?? "thư mục đó")
        : "thư mục gốc";
      const count = result.movedVideos + result.movedFolders;
      toast.success(`Đã chuyển ${count === 1 ? selection.label : `${count} mục`} tới ${where}`);
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không chuyển được"));
    } finally {
      setIsBusy(false);
    }
  }

  /**
   * Closing, and putting the destination back where it started.
   *
   * The reset used to sit in Radix's own handler, which the footer button
   * never reached: it called the parent's setter directly. So a destination
   * picked and then abandoned was still picked the next time this opened, on
   * whatever was being moved then — with "Chuyển" beside it.
   */
  function close() {
    onOpenChange(false);
    setDestination(currentFolderId);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Chuyển {selection?.label ?? "các mục"}</DialogTitle>
          <DialogDescription>Chọn nơi nó sẽ nằm trong dự án.</DialogDescription>
        </DialogHeader>

        <div className="max-h-72 min-h-0 overflow-y-auto rounded-lg border border-border p-1">
          <DestinationRow
            label="Thư mục gốc"
            depth={0}
            selected={destination === null}
            onSelect={() => setDestination(null)}
            isCurrent={currentFolderId === null}
          />
          {options.map((folder) => (
            <DestinationRow
              key={folder.id}
              label={folder.name}
              depth={folder.depth + 1}
              selected={destination === folder.id}
              onSelect={() => setDestination(folder.id)}
              isCurrent={currentFolderId === folder.id}
            />
          ))}
          {options.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              Chưa có thư mục nào khác. Tạo một thư mục để chuyển đồ vào đó.
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={close} disabled={isBusy}>
            Huỷ
          </Button>
          <Button
            onClick={() => void move()}
            disabled={isBusy || !selection || destination === currentFolderId}
          >
            {isBusy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Chuyển
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DestinationRow({
  label,
  depth,
  selected,
  isCurrent,
  onSelect,
}: {
  label: string;
  depth: number;
  selected: boolean;
  isCurrent: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors duration-150",
        selected ? "bg-accent text-accent-foreground" : "hover:bg-panel-elevated",
      )}
      style={{ paddingLeft: `${8 + depth * 16}px` }}
    >
      {depth > 0 ? (
        <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
      ) : null}
      <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {isCurrent ? <span className="text-[10px] text-muted-foreground">Đang ở đây</span> : null}
      {selected ? <Check className="size-4 shrink-0" aria-hidden /> : null}
    </button>
  );
}
