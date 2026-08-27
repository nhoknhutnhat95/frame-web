"use client";

import { useState } from "react";
import { Check, Plus } from "lucide-react";
import { NewTagForm } from "@/components/workflow/new-tag-form";
import { cn } from "@/lib/utils";
import type { TagSummaryDto } from "@/types/workflow-dto";

/**
 * The project's tags, as chips that are on or off.
 *
 * Shared by the form that makes an asset and the one that edits it, because
 * they are the same question and the answer has to look the same in both. It
 * was written for the second and copied nowhere — which is why adding a tag
 * meant creating the asset first and then opening a different dialog to say
 * what it was.
 */

const TAG_CLASS: Record<string, string> = {
  violet: "bg-chart-1/15 text-chart-1 data-[on=true]:ring-chart-1",
  blue: "bg-chart-2/15 text-chart-2 data-[on=true]:ring-chart-2",
  emerald: "bg-success/15 text-success data-[on=true]:ring-success",
  amber: "bg-warning/15 text-warning data-[on=true]:ring-warning",
  rose: "bg-chart-5/15 text-chart-5 data-[on=true]:ring-chart-5",
  cyan: "bg-chart-2/15 text-chart-2 data-[on=true]:ring-chart-2",
  slate: "bg-muted text-muted-foreground data-[on=true]:ring-muted-foreground",
};

export function TagPicker({
  tags,
  selected,
  onChange,
  label = "Tags",
  projectId,
}: {
  tags: TagSummaryDto[];
  selected: string[];
  onChange: (next: string[]) => void;
  label?: string;
  /** Given when this picker may also make a tag that does not exist yet. */
  projectId?: string;
}) {
  const [isCreating, setIsCreating] = useState(false);
  /**
   * Tags made here, which the props behind this picker do not know about yet.
   *
   * The list comes from a server render, and waiting for that to come round
   * again would mean the tag somebody just made — and is about to put on —
   * briefly not being there.
   */
  const [made, setMade] = useState<TagSummaryDto[]>([]);
  const all = [...tags, ...made.filter((tag) => !tags.some((known) => known.id === tag.id))];

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{label}</span>
      {all.length === 0 && !projectId ? (
        <p className="text-xs text-muted-foreground">This project has no tags yet.</p>
      ) : (
        // The chip lives outside the "are there any" branch on purpose: a
        // project with no tags is exactly where making the first one has to be
        // offered, and it was hidden there.
        <div className="flex flex-wrap gap-1.5">
          {all.map((tag) => {
            const isOn = selected.includes(tag.id);
            return (
              <button
                key={tag.id}
                type="button"
                aria-pressed={isOn}
                data-on={isOn}
                onClick={() =>
                  onChange(
                    isOn ? selected.filter((entry) => entry !== tag.id) : [...selected, tag.id],
                  )
                }
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-shadow duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[on=true]:ring-2",
                  TAG_CLASS[tag.color] ?? TAG_CLASS.slate,
                )}
              >
                {isOn ? <Check className="size-3" aria-hidden /> : null}
                {tag.name}
              </button>
            );
          })}

          {projectId && !isCreating ? (
            <button
              type="button"
              onClick={() => setIsCreating(true)}
              className="inline-flex items-center gap-1 rounded-md border border-dashed border-border px-2 py-1 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:border-border-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Plus className="size-3" aria-hidden />
              New tag
            </button>
          ) : null}
        </div>
      )}

      {projectId && isCreating ? (
        <NewTagForm
          projectId={projectId}
          onCancel={() => setIsCreating(false)}
          onCreated={(tag) => {
            setMade((current) => [...current, tag]);
            // Made in order to be used: putting it on is the next thing anybody
            // would do, so it is already done.
            onChange([...selected, tag.id]);
            setIsCreating(false);
          }}
        />
      ) : null}
    </div>
  );
}
