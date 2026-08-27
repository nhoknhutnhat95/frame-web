"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Check, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ReviewerPicker } from "@/components/workflow/reviewer-picker";
import { DeleteProjectDialog } from "@/components/projects/project-dialogs";
import { apiFetch, messageFor } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { TagSummaryDto } from "@/types/workflow-dto";

/**
 * Project settings: tags, default reviewers, and the project itself.
 *
 * Defaults matter because the upload form does not ask for reviewers: a video
 * created by dropping a file onto the project takes them from here, so leaving
 * them empty means nobody gets told there is something to review.
 *
 * Archiving and deleting live here as well as on the projects list. They were
 * only on the list, which meant the way to put a project away was to leave it
 * first — and the settings of a thing are where people look for what to do
 * with the thing.
 */

const TAG_COLORS = ["violet", "blue", "emerald", "amber", "rose", "cyan", "slate"] as const;

const SWATCH: Record<string, string> = {
  violet: "bg-chart-1",
  blue: "bg-chart-2",
  emerald: "bg-success",
  amber: "bg-warning",
  rose: "bg-chart-5",
  cyan: "bg-chart-2",
  slate: "bg-muted-foreground",
};

interface ProjectSettingsTabProps {
  projectId: string;
  projectName: string;
  /** Whether the project is already put away, which flips one button's sense. */
  isArchived: boolean;
  /** What the delete confirmation has to name out loud. */
  assetCount: number;
  tags: TagSummaryDto[];
  defaultInternalReviewerIds: string[];
  defaultClientReviewerIds: string[];
  canArchiveProject: boolean;
  canDeleteProject: boolean;
}

export function ProjectSettingsTab({
  projectId,
  projectName,
  isArchived,
  assetCount,
  tags,
  defaultInternalReviewerIds,
  defaultClientReviewerIds,
  canArchiveProject,
  canDeleteProject,
}: ProjectSettingsTabProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [color, setColor] = useState<(typeof TAG_COLORS)[number]>("violet");
  const [isSubmitting, setIsSubmitting] = useState(false);

  /** The tag being renamed, and the values it is being renamed to. */
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState<(typeof TAG_COLORS)[number]>("violet");
  const [isSavingTag, setIsSavingTag] = useState(false);

  const [isArchivingProject, setIsArchivingProject] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeletingProject, setIsDeletingProject] = useState(false);

  const [internalDefaults, setInternalDefaults] = useState(defaultInternalReviewerIds);
  const [clientDefaults, setClientDefaults] = useState(defaultClientReviewerIds);
  const [isSavingDefaults, setIsSavingDefaults] = useState(false);

  const defaultsChanged =
    internalDefaults.join(",") !== defaultInternalReviewerIds.join(",") ||
    clientDefaults.join(",") !== defaultClientReviewerIds.join(",");

  async function saveDefaults() {
    setIsSavingDefaults(true);
    try {
      await apiFetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        body: {
          defaultInternalReviewerIds: internalDefaults,
          defaultClientReviewerIds: clientDefaults,
        },
      });
      toast.success("Default reviewers saved");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not save those defaults"));
    } finally {
      setIsSavingDefaults(false);
    }
  }

  async function createTag() {
    const trimmed = name.trim();
    if (!trimmed) return;

    setIsSubmitting(true);
    try {
      await apiFetch(`/api/projects/${projectId}/tags`, {
        method: "POST",
        body: { name: trimmed, color },
      });
      setName("");
      toast.success("Tag created");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not create that tag"));
    } finally {
      setIsSubmitting(false);
    }
  }

  function startEditing(tag: TagSummaryDto) {
    setEditingTagId(tag.id);
    setEditName(tag.name);
    setEditColor(tag.color as (typeof TAG_COLORS)[number]);
  }

  /**
   * Renames a tag, or recolours it.
   *
   * The route for this has existed since tags did; nothing ever called it, so a
   * tag named wrongly could only be archived and made again — losing it from
   * every video it was on in the process.
   */
  async function saveTag(tag: TagSummaryDto) {
    const trimmed = editName.trim();
    if (!trimmed) return;

    setIsSavingTag(true);
    try {
      await apiFetch(`/api/tags/${tag.id}`, {
        method: "PATCH",
        body: { name: trimmed, color: editColor },
      });
      setEditingTagId(null);
      toast.success("Tag updated");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not update that tag"));
    } finally {
      setIsSavingTag(false);
    }
  }

  async function setProjectStatus(next: "active" | "archived") {
    setIsArchivingProject(true);
    try {
      await apiFetch(`/api/projects/${projectId}`, { method: "PATCH", body: { status: next } });
      toast.success(next === "archived" ? "Project archived" : "Project restored");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not change the project status"));
    } finally {
      setIsArchivingProject(false);
    }
  }

  async function deleteProject() {
    if (isDeletingProject) return;
    setIsDeletingProject(true);
    try {
      await apiFetch<void>(`/api/projects/${projectId}`, {
        method: "DELETE",
        body: { confirm: true },
      });
      toast.success("Project deleted");
      // Nothing here to come back to, so it leaves rather than refreshing onto
      // a page that no longer has anything behind it.
      router.replace("/projects");
    } catch (error) {
      toast.error(messageFor(error, "Could not delete the project"));
      setIsDeletingProject(false);
    }
  }

  async function archiveTag(tag: TagSummaryDto) {
    try {
      await apiFetch(`/api/tags/${tag.id}`, { method: "DELETE" });
      toast.success(`"${tag.name}" archived`);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not archive that tag"));
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <section className="mb-10 max-w-2xl">
        <h3 className="mb-1 text-sm font-medium">Default reviewers</h3>
        <p className="mb-4 text-xs text-muted-foreground">
          New videos start with these reviewers. Only people who already hold the matching role in
          this project can be chosen, and changing the defaults does not touch existing videos.
        </p>

        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="default-internal-reviewers">Internal reviewers</Label>
            <ReviewerPicker
              id="default-internal-reviewers"
              projectId={projectId}
              role="internal_reviewer"
              value={internalDefaults}
              onChange={setInternalDefaults}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="default-client-reviewers">Client reviewers</Label>
            <ReviewerPicker
              id="default-client-reviewers"
              projectId={projectId}
              role="client_reviewer"
              value={clientDefaults}
              onChange={setClientDefaults}
            />
          </div>
        </div>

        <Button onClick={saveDefaults} disabled={!defaultsChanged || isSavingDefaults}>
          {isSavingDefaults ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          Save defaults
        </Button>
      </section>

      <section className="max-w-2xl">
        <h3 className="mb-1 text-sm font-medium">Tags</h3>
        <p className="mb-4 text-xs text-muted-foreground">
          Tags group videos inside this project. Archiving a tag removes it from every video but
          keeps the history intact.
        </p>

        <div className="mb-4 flex items-end gap-2">
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="tag-name">New tag</Label>
            <Input
              id="tag-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void createTag();
              }}
              maxLength={40}
              placeholder="Hero cut"
              className="h-9"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="tag-color">Colour</Label>
            <Select
              value={color}
              onValueChange={(value) => setColor(value as (typeof TAG_COLORS)[number])}
            >
              <SelectTrigger id="tag-color" className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TAG_COLORS.map((option) => (
                  <SelectItem key={option} value={option}>
                    <span className={cn("size-3 rounded-full", SWATCH[option])} aria-hidden />
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Button onClick={createTag} disabled={isSubmitting || name.trim().length === 0}>
            {isSubmitting ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Plus aria-hidden />
            )}
            Add
          </Button>
        </div>

        {tags.length === 0 ? (
          <p className="text-sm text-muted-foreground">No tags yet.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {tags.map((tag) =>
              editingTagId === tag.id ? (
                <li key={tag.id} className="flex items-center gap-2 px-4 py-2">
                  <Input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void saveTag(tag);
                      if (event.key === "Escape") setEditingTagId(null);
                    }}
                    maxLength={40}
                    aria-label={`Name for the tag ${tag.name}`}
                    autoFocus
                    className="h-8 flex-1"
                  />

                  <Select
                    value={editColor}
                    onValueChange={(value) => setEditColor(value as (typeof TAG_COLORS)[number])}
                  >
                    <SelectTrigger
                      aria-label={`Colour for the tag ${tag.name}`}
                      className="h-8 w-28"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TAG_COLORS.map((option) => (
                        <SelectItem key={option} value={option}>
                          <span
                            className={cn("size-3 rounded-full", SWATCH[option])}
                            aria-hidden
                          />
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={isSavingTag || editName.trim().length === 0}
                    onClick={() => void saveTag(tag)}
                    aria-label={`Save the tag ${tag.name}`}
                  >
                    {isSavingTag ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <Check className="size-4" aria-hidden />
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setEditingTagId(null)}
                    aria-label="Stop editing this tag"
                  >
                    <X className="size-4" aria-hidden />
                  </Button>
                </li>
              ) : (
                <li key={tag.id} className="flex items-center gap-3 px-4 py-2.5">
                  <span
                    className={cn("size-3 shrink-0 rounded-full", SWATCH[tag.color])}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">{tag.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {tag.videoCount} video{tag.videoCount === 1 ? "" : "s"}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => startEditing(tag)}
                    aria-label={`Rename the tag ${tag.name}`}
                  >
                    <Pencil className="size-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => archiveTag(tag)}
                    aria-label={`Archive the tag ${tag.name}`}
                  >
                    <Trash2 className="size-4 text-destructive" aria-hidden />
                  </Button>
                </li>
              )
            )}
          </ul>
        )}
      </section>

      {canArchiveProject || canDeleteProject ? (
        <section className="mt-10 max-w-2xl">
          <h3 className="mb-1 text-sm font-medium">This project</h3>
          <p className="mb-4 text-xs text-muted-foreground">
            Archiving takes it out of the active list and leaves everything in place. Deleting does
            not.
          </p>

          <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
            {canArchiveProject ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {isArchived ? "Archived" : "Active"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {isArchived
                      ? "Nobody sees it in the project list until it is restored."
                      : "Put it away without losing anything; it can be restored."}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isArchivingProject}
                  onClick={() => void setProjectStatus(isArchived ? "active" : "archived")}
                >
                  {isArchivingProject ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : isArchived ? (
                    <ArchiveRestore aria-hidden />
                  ) : (
                    <Archive aria-hidden />
                  )}
                  {isArchived ? "Restore project" : "Archive project"}
                </Button>
              </div>
            ) : null}

            {canDeleteProject ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">Delete this project</p>
                  <p className="text-xs text-muted-foreground">
                    Every asset, comment and share link goes, and the files leave the disk.
                  </p>
                </div>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setIsConfirmingDelete(true)}
                >
                  <Trash2 aria-hidden />
                  Delete project
                </Button>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* The same warning the projects list shows, from the same component:
          one of the two drifting from the other is how a confirmation ends up
          understating what it is about to do. */}
      <DeleteProjectDialog
        project={isConfirmingDelete ? { name: projectName, assetCount } : null}
        onOpenChange={(open) => !open && setIsConfirmingDelete(false)}
        isDeleting={isDeletingProject}
        onConfirm={() => void deleteProject()}
      />
    </div>
  );
}
