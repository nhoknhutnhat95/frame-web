"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  ACCENT_CLASS,
  ACCENT_LABEL,
  PROJECT_ACCENTS,
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  type ProjectAccent,
} from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { ProjectDto } from "@/types/dto";

/**
 * The form bodies live in their own components mounted inside the dialog
 * content. Radix unmounts that content when the dialog closes, so each open
 * starts from fresh `useState` initialisers -- no reset effects needed.
 */

export interface ProjectFormValues {
  name: string;
  description: string;
  accent: ProjectAccent;
}

interface ProjectFormProps {
  project: ProjectDto | null;
  isSubmitting: boolean;
  onSubmit: (values: ProjectFormValues) => void;
  onCancel: () => void;
}

function ProjectForm({ project, isSubmitting, onSubmit, onCancel }: ProjectFormProps) {
  const isEdit = project != null;
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [accent, setAccent] = useState<ProjectAccent>(project?.accent ?? "violet");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a project name");
      return;
    }
    setError(null);
    onSubmit({ name: trimmed, description: description.trim(), accent });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle>{isEdit ? "Rename project" : "New project"}</DialogTitle>
        <DialogDescription>
          {isEdit
            ? "Update the project name, description and cover colour."
            : "Give the project a name. You can upload assets into it right after."}
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-2">
        <Label htmlFor="project-name">Name</Label>
        <Input
          id="project-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={PROJECT_NAME_MAX_LENGTH}
          placeholder="Summer campaign"
          autoFocus
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "project-name-error" : undefined}
        />
        {error ? (
          <p id="project-name-error" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="project-description">Description</Label>
        <Textarea
          id="project-description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          maxLength={PROJECT_DESCRIPTION_MAX_LENGTH}
          placeholder="Optional"
          rows={3}
        />
      </div>

      <fieldset className="flex flex-col">
        <legend className="mb-2 text-sm font-medium">Cover colour</legend>
        <div className="flex flex-wrap gap-2">
          {PROJECT_ACCENTS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setAccent(option)}
              aria-pressed={accent === option}
              aria-label={ACCENT_LABEL[option]}
              className={cn(
                "size-8 rounded-lg transition-transform duration-150",
                ACCENT_CLASS[option],
                "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--popover)] focus-visible:outline-none",
                accent === option
                  ? "scale-110 ring-2 ring-foreground ring-offset-2 ring-offset-[var(--popover)]"
                  : "hover:scale-105",
              )}
            />
          ))}
        </div>
      </fieldset>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {isEdit ? "Save changes" : "Create project"}
        </Button>
      </DialogFooter>
    </form>
  );
}

interface ProjectFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null for create, a project for edit. */
  project?: ProjectDto | null;
  isSubmitting: boolean;
  onSubmit: (values: ProjectFormValues) => void;
}

export function ProjectFormDialog({
  open,
  onOpenChange,
  project = null,
  isSubmitting,
  onSubmit,
}: ProjectFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <ProjectForm
          project={project}
          isSubmitting={isSubmitting}
          onSubmit={onSubmit}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * Only what the confirmation says out loud.
 *
 * Narrower than `ProjectDto` on purpose: the same warning is shown from the
 * projects list, which has a whole DTO, and from a project's own settings,
 * which has its name and its count and no reason to assemble the rest.
 */
export interface DeletableProject {
  name: string;
  assetCount: number;
}

interface DeleteProjectBodyProps {
  project: DeletableProject;
  isDeleting: boolean;
  onConfirm: () => void;
}

function DeleteProjectBody({ project, isDeleting, onConfirm }: DeleteProjectBodyProps) {
  const [typedName, setTypedName] = useState("");
  // Deleting removes the stored files from disk, so require the exact name.
  const confirmed = typedName.trim() === project.name;

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle className="break-words">Delete “{project.name}”?</AlertDialogTitle>
        <AlertDialogDescription>
          This permanently deletes the project, its {project.assetCount} asset
          {project.assetCount === 1 ? "" : "s"}, every comment and every share link. The files are
          removed from disk. This cannot be undone.
        </AlertDialogDescription>
      </AlertDialogHeader>

      <div className="flex flex-col gap-2">
        <Label htmlFor="confirm-project-name">
          Type <span className="font-medium break-all text-foreground">{project.name}</span> to
          confirm
        </Label>
        <Input
          id="confirm-project-name"
          value={typedName}
          onChange={(event) => setTypedName(event.target.value)}
          autoComplete="off"
        />
      </div>

      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction
          disabled={!confirmed || isDeleting}
          onClick={(event) => {
            event.preventDefault();
            onConfirm();
          }}
          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
        >
          {isDeleting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          Delete project
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

interface DeleteProjectDialogProps {
  project: DeletableProject | null;
  onOpenChange: (open: boolean) => void;
  isDeleting: boolean;
  onConfirm: () => void;
}

export function DeleteProjectDialog({
  project,
  onOpenChange,
  isDeleting,
  onConfirm,
}: DeleteProjectDialogProps) {
  return (
    <AlertDialog open={project != null} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        {project ? (
          <DeleteProjectBody project={project} isDeleting={isDeleting} onConfirm={onConfirm} />
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}
