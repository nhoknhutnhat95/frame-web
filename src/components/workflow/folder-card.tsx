"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Folder, MoreHorizontal, MoveRight, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CardActionList, type CardAction } from "@/components/workflow/card-actions";
import { DragPreview } from "@/components/workflow/drag-preview";
import { isBoardDrag, readBoardDrag, type BoardDragPayload } from "@/lib/board-drag";
import { formatAbsoluteDate, formatBytes, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { FolderSummaryDto } from "@/types/workflow-dto";
import { ASSET_COLUMNS, NotApplicable } from "@/components/workflow/asset-columns";

/**
 * A folder on the project board.
 *
 * The tab across the top is what makes it read as a folder at a glance rather
 * than as a video with an odd thumbnail, and the mosaic shows what is inside
 * without opening it. Both are empty until there is something to show, which is
 * itself the useful signal for a folder nobody has filled yet.
 */
/**
 * An outline that hugs the folder shape rather than boxing it.
 *
 * `ring` draws on an element's box, and the tab lives outside the card's box —
 * so a ring leaves the tab hanging outside the highlight, which reads as a bug.
 * Four offset drop-shadows follow the alpha silhouette of everything inside
 * instead, so the line goes up and over the tab the way the eye expects. Only
 * the outer edge is drawn: interior elements sit on opaque pixels.
 *
 * The fill has to be opaque for this to work; a translucent tint would let the
 * shadow show through the middle.
 */
const FOLDER_OUTLINE =
  "[filter:drop-shadow(2px_0_0_var(--primary))_drop-shadow(-2px_0_0_var(--primary))_drop-shadow(0_2px_0_var(--primary))_drop-shadow(0_-2px_0_var(--primary))]";

/** Solid, because the outline above is drawn from this shape's alpha. */
const FOLDER_TINT = "bg-[color-mix(in_oklab,var(--primary)_18%,var(--panel))]";

export function FolderCard({
  folder,
  href,
  selected,
  selectable,
  onSelectedChange,
  canManage,
  isList = false,
  onRename,
  onMove,
  onDelete,
  onDragStart,
  onDropItems,
  selectedCount,
}: {
  folder: FolderSummaryDto;
  href: string;
  selected: boolean;
  selectable: boolean;
  onSelectedChange: (selected: boolean) => void;
  canManage: boolean;
  /** Drawn as a table row rather than a tile, to match the asset rows. */
  isList?: boolean;
  onRename: () => void;
  onMove: () => void;
  onDelete: () => void;
  /** Writes what this drag carries — this folder, or the whole selection. */
  onDragStart: (dataTransfer: DataTransfer) => void;
  /** Something from the board was dropped on this folder. */
  onDropItems: (payload: BoardDragPayload) => void;
  /** How many things are selected, so a group drag says so on the chip. */
  selectedCount: number;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isOver, setIsOver] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const preview = useRef<HTMLDivElement>(null);

  // During dragover the payload is unreadable, so the decision to accept has
  // to come from the type alone. A folder cannot take itself, and that check
  // waits for the drop, where the ids are finally legible.
  const canAccept = (event: React.DragEvent) => canManage && isBoardDrag(event);

  const actions: CardAction[] = canManage
    ? [
        { key: "rename", label: "Rename", icon: Pencil, onSelect: onRename },
        { key: "move", label: "Move to…", icon: MoveRight, onSelect: onMove },
        {
          key: "delete",
          label: "Delete",
          icon: Trash2,
          variant: "destructive",
          separatorBefore: true,
          onSelect: onDelete,
        },
      ]
    : [];

  const card = (
    <div
      draggable={canManage}
      onDragStart={(event) => {
        if (!canManage || !event.dataTransfer) return;
        onDragStart(event.dataTransfer);
        if (preview.current) event.dataTransfer.setDragImage(preview.current, 24, 24);
        setIsDragging(true);
      }}
      onDragEnd={() => setIsDragging(false)}
      onDragOver={(event) => {
        if (!canAccept(event)) return;
        // Without this the browser refuses the drop and animates it back.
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
        "group/folder relative transition-colors duration-150",
        isList
          ? "rounded-lg hover:bg-panel-elevated"
          : "rounded-xl rounded-tl-none bg-panel hover:bg-panel-elevated",
        (selected || menuOpen) && "bg-panel-elevated",
        // A drop target says yes with colour across the whole shape, not only
        // an outline: the eye lands on the fill before it reads the edge.
        isOver && `${FOLDER_TINT} hover:${FOLDER_TINT} ${FOLDER_OUTLINE}`,
        (selected || menuOpen) && !isOver && FOLDER_OUTLINE,
        canManage && "cursor-grab active:cursor-grabbing",
        isDragging && "opacity-40",
      )}
      data-testid="folder-card"
      data-folder-id={folder.id}
      data-drop-target={isOver ? "true" : "false"}
    >
      {isList ? (
        <Link
          href={href}
          className={cn(
            "grid items-center gap-3 rounded-lg px-1 py-1.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            ASSET_COLUMNS,
          )}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                "flex h-9 w-14 shrink-0 items-center justify-center rounded-md bg-panel-elevated",
                isOver && "text-primary",
              )}
              aria-hidden
            >
              <Folder className="size-4" />
            </span>
            <span className="min-w-0 truncate text-sm font-medium" title={folder.name}>
              {folder.name}
            </span>
          </span>

          {/* A folder has no review state, nobody uploaded it, and nothing has
              been said about it — four columns that belong to assets only. */}
          <NotApplicable />
          <span className="truncate text-xs text-muted-foreground">
            {formatAbsoluteDate(folder.createdAt)}
          </span>
          <NotApplicable />
          <NotApplicable />
          <NotApplicable />
          <span className="text-xs text-muted-foreground">
            {folder.byteSize > 0 ? formatBytes(folder.byteSize) : "—"}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {isOver ? (
              <span className="font-medium text-primary">Move to folder</span>
            ) : (
              `${folder.itemCount} ${pluralize(folder.itemCount, "Item")}`
            )}
          </span>
          <span aria-hidden />
        </Link>
      ) : (
        <>
          {/* The tab that makes the shape read as a folder before anything is read. */}
          <span
            className={cn(
              // Overlaps the body so the two read as one piece of material.
              "absolute -top-2.5 left-0 h-4 w-16 rounded-t-lg bg-panel transition-colors duration-150 group-hover/folder:bg-panel-elevated",
              (selected || menuOpen) && "bg-panel-elevated",
              isOver && `${FOLDER_TINT} group-hover/folder:${FOLDER_TINT}`,
            )}
            aria-hidden
          />

          <Link
            href={href}
            className="relative block p-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <FolderMosaic posters={folder.previewPosterUrls} />

            <p className="mt-3 truncate text-sm font-medium" title={folder.name}>
              {folder.name}
            </p>
            {/* The count line becomes the promise while something hovers over it. */}
            <p
              className={cn(
                "mt-0.5 text-xs",
                isOver ? "font-medium text-primary" : "text-muted-foreground",
              )}
            >
              {isOver ? (
                "Move to folder"
              ) : (
                <>
                  {folder.itemCount} {pluralize(folder.itemCount, "Item")}
                  {folder.byteSize > 0 ? ` • ${formatBytes(folder.byteSize)}` : ""}
                </>
              )}
            </p>
          </Link>
        </>
      )}

      {selectable ? (
        <span
          className={cn(
            "absolute top-5 left-5 transition-opacity duration-150",
            selected ? "opacity-100" : "opacity-0 group-hover/folder:opacity-100",
          )}
        >
          <Checkbox
            checked={selected}
            onCheckedChange={(next) => onSelectedChange(next === true)}
            aria-label={`Select ${folder.name}`}
            className="bg-background/90"
          />
        </span>
      ) : null}

      {actions.length > 0 ? (
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-2 bottom-2 size-6"
              aria-label={`Actions for ${folder.name}`}
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <CardActionList actions={actions} surface="dropdown" />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );

  const chip = canManage ? (
    <DragPreview
      ref={preview}
      isFolder
      posterUrl={folder.previewPosterUrls[0] ?? null}
      caption={folder.name}
      count={selected ? selectedCount : 1}
    />
  ) : null;

  if (actions.length === 0) {
    return (
      <>
        {card}
        {chip}
      </>
    );
  }

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
        <ContextMenuContent>
          <CardActionList actions={actions} surface="context" heading={folder.name} />
        </ContextMenuContent>
      </ContextMenu>
      {chip}
    </>
  );
}

/**
 * Up to three posters from inside, one large beside two stacked.
 *
 * Empty slots stay as panels rather than collapsing, so folders keep the same
 * shape whether they hold one video or forty. These are identification
 * thumbnails at 60-odd pixels, so they crop to fill rather than letterboxing
 * the way the review grid does.
 */
function FolderMosaic({ posters }: { posters: string[] }) {
  const [big, ...rest] = posters;

  return (
    <div className="grid aspect-[16/10] grid-cols-[1.9fr_1fr] gap-1 overflow-hidden rounded-lg">
      <Tile src={big} empty={<Folder className="size-7 text-muted-foreground/40" aria-hidden />} />
      <div className="grid grid-rows-2 gap-1">
        <Tile src={rest[0]} />
        <Tile src={rest[1]} />
      </div>
    </div>
  );
}

function Tile({ src, empty }: { src?: string; empty?: React.ReactNode }) {
  return (
    <span className="relative flex items-center justify-center overflow-hidden rounded bg-panel-elevated">
      {src ? (
        <Image
          src={src}
          alt=""
          fill
          sizes="160px"
          className="object-cover"
          unoptimized
          draggable={false}
        />
      ) : (
        empty
      )}
    </span>
  );
}
