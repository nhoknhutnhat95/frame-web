"use client";

import { useCallback, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowDownAZ,
  Check,
  LayoutGrid,
  List,
  ListFilter,
  MoreHorizontal,
  Plus,
  Users,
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ProjectCard } from "@/components/projects/project-card";
import { ProjectListRow } from "@/components/projects/project-list-row";
import { DeleteProjectDialog, ProjectFormDialog } from "@/components/projects/project-dialogs";
import { EmptyState } from "@/components/common/empty-state";
import { LoadMore } from "@/components/common/load-more";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { apiFetch, messageFor } from "@/lib/api-client";
import { STORAGE_KEYS, type ProjectAccent } from "@/lib/constants";
import { initialsOf } from "@/lib/format";
import {
  PendingInvitations,
  type PendingInvitation,
} from "@/components/projects/pending-invitations";
import { cn } from "@/lib/utils";
import type { ProjectDto, WorkspaceDto } from "@/types/dto";
import type { ProjectSort, ProjectStatus } from "@/schemas/project";

type ViewMode = "grid" | "list";

const SORT_LABELS: Record<ProjectSort, string> = {
  "name-asc": "Name A–Z",
  "name-desc": "Name Z–A",
  "updated-desc": "Recently updated",
  "updated-asc": "Oldest updated",
};

const FILTER_LABELS: Record<ProjectStatus, string> = {
  active: "Active Projects",
  archived: "Archived Projects",
};

interface ProjectDashboardProps {
  workspace: WorkspaceDto;
  /** Invitations waiting for this account, across every workspace. */
  invitations: PendingInvitation[];
  projects: ProjectDto[];
  nextCursor: string | null;
  status: ProjectStatus;
  sort: ProjectSort;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export function ProjectDashboard({
  workspace,
  invitations,
  projects,
  nextCursor,
  status,
  sort,
  canCreate,
  canEdit,
  canDelete,
}: ProjectDashboardProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isNavigating, startNavigation] = useTransition();

  const [view, setView] = useLocalStorage<ViewMode>(STORAGE_KEYS.projectView, "grid");

  // Pages loaded on top of the server-rendered first page.
  const [extraProjects, setExtraProjects] = useState<ProjectDto[]>([]);
  const [cursor, setCursor] = useState(nextCursor);
  const [serverCursor, setServerCursor] = useState(nextCursor);

  // A new first page from the server (filter, sort or a refresh after a
  // mutation) invalidates anything already paged in.
  if (serverCursor !== nextCursor) {
    setServerCursor(nextCursor);
    setExtraProjects([]);
    setCursor(nextCursor);
  }

  const visibleProjects = extraProjects.length > 0 ? [...projects, ...extraProjects] : projects;

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectDto | null>(null);
  const [deleting, setDeleting] = useState<ProjectDto | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  /** Filter and sort live in the URL so the view is shareable and restorable. */
  const setParam = useCallback(
    (key: string, value: string) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set(key, value);
      startNavigation(() => router.replace(`?${params.toString()}`, { scroll: false }));
    },
    [router, searchParams],
  );

  const openCreate = useCallback(() => {
    setEditing(null);
    setFormOpen(true);
  }, []);

  const openRename = useCallback((project: ProjectDto) => {
    setEditing(project);
    setFormOpen(true);
  }, []);

  async function handleSubmit(values: {
    name: string;
    description: string;
    accent: ProjectAccent;
  }) {
    if (isSubmitting) return; // Guards against a double submit creating twins.
    setIsSubmitting(true);
    try {
      if (editing) {
        await apiFetch<ProjectDto>(`/api/projects/${editing.id}`, {
          method: "PATCH",
          body: values,
        });
        toast.success("Project updated");
      } else {
        const created = await apiFetch<ProjectDto>("/api/projects", {
          method: "POST",
          body: { workspaceId: workspace.id, ...values },
        });
        toast.success("Project created", {
          action: {
            label: "Open",
            onClick: () => router.push(`/w/${workspace.slug}/projects/${created.id}`),
          },
        });
      }
      setFormOpen(false);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not save the project"));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleArchiveToggle(project: ProjectDto) {
    const nextStatus: ProjectStatus = project.status === "archived" ? "active" : "archived";
    try {
      await apiFetch<ProjectDto>(`/api/projects/${project.id}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      toast.success(nextStatus === "archived" ? "Project archived" : "Project restored");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not change the project status"));
    }
  }

  async function handleDelete() {
    if (!deleting || isDeleting) return;
    setIsDeleting(true);
    try {
      await apiFetch<void>(`/api/projects/${deleting.id}`, {
        method: "DELETE",
        body: { confirm: true },
      });
      toast.success("Project deleted");
      setDeleting(null);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not delete the project"));
    } finally {
      setIsDeleting(false);
    }
  }

  const cardActions = {
    onRename: openRename,
    onArchiveToggle: handleArchiveToggle,
    onDelete: setDeleting,
    canEdit,
    canDelete,
  };

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", isNavigating && "opacity-70")}>
      <div className="flex flex-wrap items-center justify-between gap-4 px-6 pt-6 pb-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">
            {initialsOf(workspace.name)}
          </span>
          <h1 className="truncate text-2xl font-semibold tracking-tight" title={workspace.name}>
            {workspace.name}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-panel px-2.5 text-xs text-muted-foreground">
                <Users className="size-3.5" aria-hidden />1
              </span>
            </TooltipTrigger>
            <TooltipContent>You are the only member of this workspace</TooltipContent>
          </Tooltip>

          {canCreate ? (
            <Button onClick={openCreate} size="sm">
              <Plus aria-hidden />
              New Project
            </Button>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger
              className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label="Workspace options"
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{workspace.name}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href={`/w/${workspace.slug}?status=archived&sort=${sort}`}>
                  View archived projects
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="px-6">
        <PendingInvitations invitations={invitations} />
      </div>

      <div className="flex flex-wrap items-center gap-3 px-6 pb-5">
        <div
          role="group"
          aria-label="View mode"
          className="flex items-center rounded-lg border border-border bg-panel p-0.5"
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
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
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

        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <ListFilter className="size-4" aria-hidden />
            Filtered by <span className="text-foreground">{FILTER_LABELS[status]}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {(Object.keys(FILTER_LABELS) as ProjectStatus[]).map((option) => (
              <DropdownMenuCheckboxItem
                key={option}
                checked={status === option}
                onSelect={() => setParam("status", option)}
              >
                {FILTER_LABELS[option]}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <ArrowDownAZ className="size-4" aria-hidden />
            Sorted by <span className="text-foreground">{SORT_LABELS[sort]}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {(Object.keys(SORT_LABELS) as ProjectSort[]).map((option) => (
              <DropdownMenuItem key={option} onSelect={() => setParam("sort", option)}>
                <Check
                  className={cn("size-4", sort === option ? "opacity-100" : "opacity-0")}
                  aria-hidden
                />
                {SORT_LABELS[option]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10">
        {visibleProjects.length === 0 ? (
          status === "archived" ? (
            <EmptyState
              title="No archived projects"
              description="Projects you archive appear here, and you can restore them at any time."
              action={
                <Button variant="outline" onClick={() => setParam("status", "active")}>
                  View active projects
                </Button>
              }
            />
          ) : (
            <EmptyState
              title="No projects yet"
              description={
                canCreate
                  ? "Create your first project to start uploading video for review."
                  : "Ask a workspace owner to create a project for you."
              }
              action={
                canCreate ? (
                  <Button onClick={openCreate}>
                    <Plus aria-hidden />
                    New Project
                  </Button>
                ) : undefined
              }
            />
          )
        ) : view === "grid" ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-5">
            {visibleProjects.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                workspaceName={workspace.name}
                workspaceSlug={workspace.slug}
                {...cardActions}
              />
            ))}

            {canCreate && status === "active" ? (
              <button
                type="button"
                onClick={openCreate}
                className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2.5 rounded-xl border border-border text-muted-foreground transition-colors duration-150 hover:border-border-strong hover:bg-panel hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className="flex size-10 items-center justify-center rounded-full bg-panel-elevated">
                  <Plus className="size-5" aria-hidden />
                </span>
                <span className="text-sm">New Project</span>
              </button>
            ) : null}
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {visibleProjects.map((project) => (
              <ProjectListRow
                key={project.id}
                project={project}
                workspaceSlug={workspace.slug}
                {...cardActions}
              />
            ))}
          </div>
        )}

        <LoadMore<ProjectDto>
          endpoint={`/api/projects?workspaceId=${workspace.id}&status=${status}&sort=${sort}`}
          cursor={cursor}
          label="Load more projects"
          onLoaded={(items, next) => {
            setExtraProjects((current) => [...current, ...items]);
            setCursor(next);
          }}
        />
      </div>

      <ProjectFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        project={editing}
        isSubmitting={isSubmitting}
        onSubmit={handleSubmit}
      />
      <DeleteProjectDialog
        project={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        isDeleting={isDeleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}
