"use client";

import { useEffect, useState } from "react";
import { Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/utils";

/**
 * Picks reviewers for a video, or the project defaults.
 *
 * The candidate list comes from `/reviewers`, which returns names and ids only.
 * Anyone already assigned but no longer eligible still shows in the trigger, so
 * a stale assignment is visible rather than quietly dropped.
 */

export interface ReviewerOption {
  userId: string;
  name: string;
}

type ReviewerRole = "internal_reviewer" | "client_reviewer";

interface ReviewerPickerProps {
  projectId: string;
  role: ReviewerRole;
  value: string[];
  onChange: (next: string[]) => void;
  id?: string;
  disabled?: boolean;
}

/** One fetch per project, shared by every picker on the screen. */
const cache = new Map<string, Promise<Record<ReviewerRole, ReviewerOption[]>>>();

function loadReviewers(projectId: string) {
  const existing = cache.get(projectId);
  if (existing) return existing;

  const promise = apiFetch<Record<ReviewerRole, ReviewerOption[]>>(
    `/api/projects/${projectId}/reviewers`,
  ).catch((error: unknown) => {
    // A failed fetch must not be cached, or the picker never recovers.
    cache.delete(projectId);
    throw error;
  });
  cache.set(projectId, promise);
  return promise;
}

export function invalidateReviewerCache(projectId: string) {
  cache.delete(projectId);
}

export function ReviewerPicker({
  projectId,
  role,
  value,
  onChange,
  id,
  disabled,
}: ReviewerPickerProps) {
  const [open, setOpen] = useState(false);

  // One piece of state keyed by the request it belongs to: a projectId or role
  // change makes the previous answer stale without needing an effect to clear
  // it, which keeps the effect body free of synchronous setState.
  const key = `${projectId}:${role}`;
  const [loaded, setLoaded] = useState<{
    key: string;
    options: ReviewerOption[] | null;
    failed: boolean;
  }>({ key, options: null, failed: false });

  useEffect(() => {
    let active = true;
    loadReviewers(projectId)
      .then((byRole) => {
        if (active) setLoaded({ key, options: byRole[role] ?? [], failed: false });
      })
      .catch(() => {
        if (active) setLoaded({ key, options: [], failed: true });
      });
    return () => {
      active = false;
    };
  }, [projectId, role, key]);

  const options = loaded.key === key ? loaded.options : null;
  const failed = loaded.key === key && loaded.failed;

  const known = new Map((options ?? []).map((option) => [option.userId, option.name]));
  const selected = value.map((userId) => ({
    userId,
    name: known.get(userId) ?? "No longer eligible",
    isStale: options != null && !known.has(userId),
  }));

  const label =
    selected.length === 0
      ? role === "internal_reviewer"
        ? "No internal reviewer"
        : "No client reviewer"
      : selected.map((entry) => entry.name).join(", ");

  function toggle(userId: string) {
    onChange(
      value.includes(userId) ? value.filter((entry) => entry !== userId) : [...value, userId],
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="h-9 w-full justify-between font-normal"
        >
          <span
            className={cn(
              "truncate",
              selected.length === 0 && "text-muted-foreground",
              selected.some((entry) => entry.isStale) && "text-warning",
            )}
          >
            {label}
          </span>
          {options == null && !failed ? (
            <Loader2 className="size-4 shrink-0 animate-spin opacity-50" aria-hidden />
          ) : (
            <ChevronsUpDown className="size-4 shrink-0 opacity-50" aria-hidden />
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <Command>
          <CommandInput placeholder="Search people…" />
          <CommandList>
            <CommandEmpty>
              {failed
                ? "Could not load the reviewer list."
                : role === "internal_reviewer"
                  ? "Nobody in this project has the internal reviewer role."
                  : "Nobody in this project has the client reviewer role."}
            </CommandEmpty>
            <CommandGroup>
              {(options ?? []).map((option) => (
                <CommandItem
                  key={option.userId}
                  value={option.name}
                  onSelect={() => toggle(option.userId)}
                >
                  <Check
                    className={cn(
                      "size-4",
                      value.includes(option.userId) ? "opacity-100" : "opacity-0",
                    )}
                    aria-hidden
                  />
                  {option.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
