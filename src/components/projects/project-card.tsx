"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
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

interface ProjectCardProps extends ProjectCardActions {
  project: ProjectDto;
}

export function ProjectCard({ project, ...handlers }: ProjectCardProps) {
  const href = `/projects/${project.id}`;
  const isArchived = project.status === "archived";
  const actions = projectActions(project, handlers);
  // Either menu, so the cover says which project it is about.
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <ProjectContextMenu project={project} actions={actions} onOpenChange={setMenuOpen}>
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
              menuOpen && "ring-2 ring-primary ring-offset-2 ring-offset-[var(--background)]",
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
            </div>

            {isArchived || project.isClientProject ? (
              <span className="absolute top-2 left-2 flex gap-1">
                {isArchived ? (
                  <span className="rounded-md bg-background/85 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    Đã lưu trữ
                  </span>
                ) : null}
                {/* Why somebody who was never invited sees it (D160). */}
                {project.isClientProject ? (
                  <span
                    className="rounded-md bg-background/85 px-1.5 py-0.5 text-[10px] font-medium text-foreground"
                    title="Do tài khoản khách hàng tạo: mọi tài khoản không phải khách hàng đều xem và tải về được"
                  >
                    Khách hàng
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
        </Link>

        <div className="flex items-center justify-between gap-2 px-1 pt-2">
          <p className="truncate text-xs text-muted-foreground">
            {project.assetCount > 0 ? `${project.assetCount} nội dung · ` : ""}
            Sửa <RelativeTime value={project.updatedAt} />
          </p>

          {actions.length > 0 ? (
            <ProjectActionsButton
              project={project}
              actions={actions}
              className="size-6"
              onOpenChange={setMenuOpen}
            />
          ) : null}
        </div>
      </article>
    </ProjectContextMenu>
  );
}
