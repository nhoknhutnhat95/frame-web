"use client";

import { useRouter } from "next/navigation";
import { FolderOpen } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { pluralize } from "@/lib/format";
import type { ProjectDto, WorkspaceDto } from "@/types/dto";

interface UploadTargetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: WorkspaceDto;
  projects: ProjectDto[];
}

/**
 * The rail upload button needs a destination. This picks the project, then
 * hands off to that project page with the file dialog already open.
 */
export function UploadTargetDialog({
  open,
  onOpenChange,
  workspace,
  projects,
}: UploadTargetDialogProps) {
  const router = useRouter();

  function choose(projectId: string) {
    onOpenChange(false);
    router.push(`/w/${workspace.slug}/projects/${projectId}?upload=1`);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Upload to a project</DialogTitle>
          <DialogDescription>Choose where these videos should live.</DialogDescription>
        </DialogHeader>

        <ScrollArea className="max-h-80">
          <ul className="flex flex-col gap-1 pr-3">
            {projects.map((project) => (
              <li key={project.id}>
                <button
                  type="button"
                  onClick={() => choose(project.id)}
                  className="hover:bg-panel-elevated focus-visible:ring-ring flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none"
                >
                  <span
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-md",
                      `accent-${project.accent}`,
                    )}
                  >
                    <FolderOpen className="size-4 text-white/90" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{project.name}</span>
                    <span className="text-muted-foreground block text-xs">
                      {project.assetCount} {pluralize(project.assetCount, "video")}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
