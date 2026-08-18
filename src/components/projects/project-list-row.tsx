"use client";

import Link from "next/link";
import Image from "next/image";
import { Archive, ArchiveRestore, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { ACCENT_CLASS } from "@/lib/constants";
import { formatRelativeTime, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ProjectCardActions } from "@/components/projects/project-card";
import type { ProjectDto } from "@/types/dto";

interface ProjectListRowProps extends ProjectCardActions {
  project: ProjectDto;
  workspaceSlug: string;
}

export function ProjectListRow({
  project,
  workspaceSlug,
  onRename,
  onArchiveToggle,
  onDelete,
  canEdit,
  canDelete,
}: ProjectListRowProps) {
  const isArchived = project.status === "archived";
  const hasMenu = canEdit || canDelete;

  return (
    <div className="hover:bg-panel flex items-center gap-4 px-4 py-3 transition-colors duration-150">
      <Link
        href={`/w/${workspaceSlug}/projects/${project.id}`}
        className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-4 rounded-lg focus-visible:ring-2 focus-visible:outline-none"
      >
        <span
          className={cn(
            "relative h-10 w-14 shrink-0 overflow-hidden rounded-md",
            !project.coverPosterUrl && ACCENT_CLASS[project.accent],
            project.coverPosterUrl && "bg-panel-elevated",
          )}
        >
          {project.coverPosterUrl ? (
            <Image
              src={project.coverPosterUrl}
              alt=""
              fill
              sizes="56px"
              className="object-cover"
              loading="lazy"
              unoptimized
            />
          ) : null}
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{project.name}</span>
            {isArchived ? (
              <Badge variant="secondary" className="text-[10px]">
                Archived
              </Badge>
            ) : null}
          </span>
          {project.description ? (
            <span className="text-muted-foreground block truncate text-xs">
              {project.description}
            </span>
          ) : null}
        </span>

        <span className="text-muted-foreground hidden w-24 shrink-0 text-xs sm:block">
          {project.assetCount} {pluralize(project.assetCount, "video")}
        </span>
        <span className="text-muted-foreground hidden w-32 shrink-0 text-xs md:block">
          Updated {formatRelativeTime(project.updatedAt)}
        </span>
      </Link>

      {hasMenu ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            className="text-muted-foreground hover:text-foreground hover:bg-panel-elevated focus-visible:ring-ring flex size-7 shrink-0 items-center justify-center rounded-md transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none"
            aria-label={`Actions for ${project.name}`}
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            {canEdit ? (
              <>
                <DropdownMenuItem onSelect={() => onRename(project)}>
                  <Pencil aria-hidden />
                  Rename
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onArchiveToggle(project)}>
                  {isArchived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
                  {isArchived ? "Restore" : "Archive"}
                </DropdownMenuItem>
              </>
            ) : null}
            {canEdit && canDelete ? <DropdownMenuSeparator /> : null}
            {canDelete ? (
              <DropdownMenuItem variant="destructive" onSelect={() => onDelete(project)}>
                <Trash2 aria-hidden />
                Delete
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
