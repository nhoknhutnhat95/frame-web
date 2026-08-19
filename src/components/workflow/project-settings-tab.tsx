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
import { apiFetch, messageFor } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { TagSummaryDto } from "@/types/workflow-dto";

/** Project settings: tag management for now. */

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
}

export function ProjectSettingsTab({ projectId, tags }: ProjectSettingsTabProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [color, setColor] = useState<(typeof TAG_COLORS)[number]>("violet");
  const [isSubmitting, setIsSubmitting] = useState(false);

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
      <section className="max-w-2xl">
        <h3 className="mb-1 text-sm font-medium">Tags</h3>
        <p className="text-muted-foreground mb-4 text-xs">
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
            {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus aria-hidden />}
            Add
          </Button>
        </div>

        {tags.length === 0 ? (
          <p className="text-muted-foreground text-sm">No tags yet.</p>
        ) : (
          <ul className="border-border divide-border overflow-hidden rounded-xl border divide-y">
            {tags.map((tag) => (
              <li key={tag.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className={cn("size-3 shrink-0 rounded-full", SWATCH[tag.color])} aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm">{tag.name}</span>
                <span className="text-muted-foreground shrink-0 text-xs">
                  {tag.videoCount} video{tag.videoCount === 1 ? "" : "s"}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => archiveTag(tag)}
                  aria-label={`Archive the tag ${tag.name}`}
                >
                  <Trash2 className="text-destructive size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
