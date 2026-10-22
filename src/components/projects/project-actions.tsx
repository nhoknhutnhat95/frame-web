"use client";

import { Archive, ArchiveRestore, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CardActionList, type CardAction } from "@/components/workflow/card-actions";
import { cn } from "@/lib/utils";
import type { ProjectDto } from "@/types/dto";

/**
 * What can be done to a project from the projects page.
 *
 * One list, for the `⋯` button and for right-clicking the card or the row, so
 * the two cannot drift apart — the arrangement the board's cards already use
 * (`card-actions`). Empty when the viewer may do none of it, and then neither
 * menu is drawn: right-clicking a project you cannot change gives the browser's
 * own menu, as it always did.
 */

export interface ProjectCardActions {
  onRename: (project: ProjectDto) => void;
  onArchiveToggle: (project: ProjectDto) => void;
  onDelete: (project: ProjectDto) => void;
  canEdit: boolean;
  canDelete: boolean;
}

export function projectActions(project: ProjectDto, handlers: ProjectCardActions): CardAction[] {
  const isArchived = project.status === "archived";
  const actions: CardAction[] = [];

  if (handlers.canEdit) {
    actions.push(
      {
        key: "rename",
        label: "Đổi tên",
        icon: Pencil,
        onSelect: () => handlers.onRename(project),
      },
      {
        key: "archive",
        label: isArchived ? "Khôi phục" : "Lưu trữ",
        icon: isArchived ? ArchiveRestore : Archive,
        onSelect: () => handlers.onArchiveToggle(project),
      },
    );
  }

  if (handlers.canDelete) {
    actions.push({
      key: "delete",
      label: "Xoá",
      icon: Trash2,
      variant: "destructive",
      // Drawn only when something stands above it.
      separatorBefore: true,
      onSelect: () => handlers.onDelete(project),
    });
  }

  return actions;
}

/** The `⋯` button beside a project. */
export function ProjectActionsButton({
  project,
  actions,
  className,
  onOpenChange,
}: {
  project: ProjectDto;
  actions: CardAction[];
  className?: string;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        className={cn(
          "flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          className,
        )}
        aria-label={`Thao tác với ${project.name}`}
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <CardActionList actions={actions} surface="dropdown" />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Right-click anywhere on a project for the same list.
 *
 * Named at the top, because it opens wherever the pointer was rather than
 * beside the button, and a grid of covers does not always make plain which
 * one was clicked.
 */
export function ProjectContextMenu({
  project,
  actions,
  onOpenChange,
  children,
}: {
  project: ProjectDto;
  actions: CardAction[];
  onOpenChange?: (open: boolean) => void;
  children: React.ReactElement;
}) {
  if (actions.length === 0) return children;

  return (
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <CardActionList actions={actions} surface="context" heading={project.name} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
