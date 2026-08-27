"use client";

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

/**
 * Making a tag, wherever somebody is trying to file something under one.
 *
 * Creating tags used to be an administrator's job in project settings, which
 * meant filing your own work under a label nobody had made yet was not
 * something you could do — you asked, and waited. Making one is part of filing,
 * so it lives with the filing; renaming and archiving stay in settings, because
 * those reach across every asset the tag is already on.
 */

export const TAG_COLORS = ["violet", "blue", "emerald", "amber", "rose", "cyan", "slate"] as const;

export const TAG_SWATCH: Record<string, string> = {
  violet: "bg-chart-1",
  blue: "bg-chart-2",
  emerald: "bg-success",
  amber: "bg-warning",
  rose: "bg-chart-5",
  cyan: "bg-chart-2",
  slate: "bg-muted-foreground",
};

export function NewTagForm({
  projectId,
  onCreated,
  onCancel,
  autoFocus = true,
}: {
  projectId: string;
  /** Handed the tag that now exists, so the caller can put it straight on. */
  onCreated: (tag: TagSummaryDto) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<(typeof TAG_COLORS)[number]>("violet");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function create() {
    const trimmed = name.trim();
    if (!trimmed || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const tag = await apiFetch<TagSummaryDto>(`/api/projects/${projectId}/tags`, {
        method: "POST",
        body: { name: trimmed, color },
      });
      setName("");
      onCreated(tag);
    } catch (error) {
      toast.error(messageFor(error, "Không tạo được thẻ đó"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex items-end gap-2">
      <Input
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void create();
          }
          if (event.key === "Escape") onCancel?.();
        }}
        maxLength={40}
        autoFocus={autoFocus}
        aria-label="Tên thẻ mới"
        placeholder="Bản chính"
        className="h-8 flex-1"
      />

      <Select value={color} onValueChange={(value) => setColor(value as typeof color)}>
        <SelectTrigger aria-label="Màu thẻ mới" className="h-8 w-28">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {TAG_COLORS.map((option) => (
            <SelectItem key={option} value={option}>
              <span className={cn("size-3 rounded-full", TAG_SWATCH[option])} aria-hidden />
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Button
        type="button"
        size="sm"
        onClick={() => void create()}
        disabled={isSubmitting || name.trim().length === 0}
      >
        {isSubmitting ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Plus aria-hidden />
        )}
        Create
      </Button>
    </div>
  );
}
