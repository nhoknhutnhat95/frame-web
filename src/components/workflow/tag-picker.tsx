"use client";

import { Check } from "lucide-react";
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
}: {
  tags: TagSummaryDto[];
  selected: string[];
  onChange: (next: string[]) => void;
  label?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{label}</span>
      {tags.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          This project has no tags yet. An admin can create them in Settings.
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => {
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
        </div>
      )}
    </div>
  );
}
