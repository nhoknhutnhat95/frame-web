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
import { ACCENT_CLASS } from "@/lib/constants";
import { formatRelativeTime, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ProjectDto } from "@/types/dto";

export interface ProjectCardActions {
  onRename: (project: ProjectDto) => void;
  onArchiveToggle: (project: ProjectDto) => void;
  onDelete: (project: ProjectDto) => void;
  canEdit: boolean;
  canDelete: boolean;
}

interface ProjectCardProps extends ProjectCardActions {
  project: ProjectDto;
  workspaceName: string;
  workspaceSlug: string;
}

export function ProjectCard({
  project,
  workspaceName,
  workspaceSlug,
  onRename,
  onArchiveToggle,
  onDelete,
  canEdit,
  canDelete,
}: ProjectCardProps) {
  const href = `/w/${workspaceSlug}/projects/${project.id}`;
  const isArchived = project.status === "archived";
  const hasMenu = canEdit || canDelete;

  return (
    <article className="group relative flex w-full flex-col">
      <Link
        href={href}
        className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--background)] focus-visible:outline-none"
      >
        <div
          className={cn(
            "relative aspect-[4/3] w-full overflow-hidden rounded-xl",
            !project.coverPosterUrl && ACCENT_CLASS[project.accent],
            project.coverPosterUrl && "bg-panel",
          )}
        >
          {project.coverPosterUrl ? (
            <Image
              src={project.coverPosterUrl}
              alt=""
              fill
              sizes="240px"
              className="object-cover"
              loading="lazy"
              unoptimized
            />
          ) : null}

          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-3">
            <h3 className="truncate text-sm font-semibold text-white">{project.name}</h3>
            <p className="truncate text-xs text-white/70">{workspaceName}</p>
          </div>

          {isArchived ? (
            <span className="absolute top-2 left-2 rounded-md bg-background/85 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              Archived
            </span>
          ) : null}
        </div>
      </Link>

      <div className="flex items-center justify-between gap-2 px-1 pt-2">
        <p className="truncate text-xs text-muted-foreground">
          {project.assetCount > 0
            ? `${project.assetCount} ${pluralize(project.assetCount, "asset")} · `
            : ""}
          Updated {formatRelativeTime(project.updatedAt)}
        </p>

        {hasMenu ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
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
    </article>
  );
}
