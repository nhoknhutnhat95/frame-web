"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Badge } from "@/components/ui/badge";
import {
  ProjectActionsButton,
  ProjectContextMenu,
  projectActions,
  type ProjectCardActions,
} from "@/components/projects/project-actions";
import { ACCENT_CLASS } from "@/lib/constants";
import { RelativeTime } from "@/components/common/relative-time";
import { cn } from "@/lib/utils";
import type { ProjectDto } from "@/types/dto";

interface ProjectListRowProps extends ProjectCardActions {
  project: ProjectDto;
}

export function ProjectListRow({ project, ...handlers }: ProjectListRowProps) {
  const isArchived = project.status === "archived";
  const actions = projectActions(project, handlers);
  // Either menu keeps the row lit, so it is plain which one it is about.
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <ProjectContextMenu project={project} actions={actions} onOpenChange={setMenuOpen}>
      <div
        className={cn(
          "flex items-center gap-4 px-4 py-3 transition-colors duration-150 hover:bg-panel",
          menuOpen && "bg-panel",
        )}
      >
        <Link
          href={`/projects/${project.id}`}
          className="flex min-w-0 flex-1 items-center gap-4 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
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
                  Đã lưu trữ
                </Badge>
              ) : null}
              {project.isClientProject ? (
                <Badge
                  variant="outline"
                  className="text-[10px]"
                  title="Do tài khoản khách hàng tạo: mọi tài khoản không phải khách hàng đều xem và tải về được"
                >
                  Khách hàng
                </Badge>
              ) : null}
            </span>
            {project.description ? (
              <span className="block truncate text-xs text-muted-foreground">
                {project.description}
              </span>
            ) : null}
          </span>

          <span className="hidden w-24 shrink-0 text-xs text-muted-foreground sm:block">
            {project.assetCount} video
          </span>
          <span className="hidden w-32 shrink-0 text-xs text-muted-foreground md:block">
            Sửa <RelativeTime value={project.updatedAt} />
          </span>
        </Link>

        {actions.length > 0 ? (
          <ProjectActionsButton
            project={project}
            actions={actions}
            className="size-7"
            onOpenChange={setMenuOpen}
          />
        ) : null}
      </div>
    </ProjectContextMenu>
  );
}
