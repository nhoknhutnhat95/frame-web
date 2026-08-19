"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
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
import { apiFetch, messageFor } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { TagSummaryDto } from "@/types/workflow-dto";

/**
 * Project settings: tags, and the reviewers a new video inherits.
 *
 * Defaults matter because the upload form does not ask for reviewers: a video
 * created by dropping a file onto the project takes them from here, so leaving
 * them empty means nobody gets told there is something to review.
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
  tags: TagSummaryDto[];
  defaultInternalReviewerIds: string[];
  defaultClientReviewerIds: string[];
}

export function ProjectSettingsTab({
  projectId,
  tags,
  defaultInternalReviewerIds,
  defaultClientReviewerIds,
}: ProjectSettingsTabProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [color, setColor] = useState<(typeof TAG_COLORS)[number]>("violet");
  const [isSubmitting, setIsSubmitting] = useState(false);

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
            {tags.map((tag) => (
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
                  onClick={() => archiveTag(tag)}
                  aria-label={`Archive the tag ${tag.name}`}
                >
                  <Trash2 className="size-4 text-destructive" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
