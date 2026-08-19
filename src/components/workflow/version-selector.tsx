"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, History } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { VersionSummaryDto } from "@/types/workflow-dto";

interface VersionSelectorProps {
  versions: VersionSummaryDto[];
  selectedId: string;
}

/**
 * Version history picker.
 *
 * Switching version changes the URL, so the server re-renders with that
 * version's comments, annotations and decisions rather than mixing them.
 */
export function VersionSelector({ versions, selectedId }: VersionSelectorProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selected = versions.find((version) => version.id === selectedId) ?? versions[0];

  if (!selected) return null;

  function select(versionId: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("version", versionId);
    router.push(`?${params.toString()}`, { scroll: false });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="bg-panel border-border hover:border-border-strong focus-visible:ring-ring flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none">
        <History className="size-3.5" aria-hidden />
        <span className="font-medium">v{selected.versionNumber}</span>
        <span className="text-muted-foreground">of {versions.length}</span>
        <ChevronDown className="size-3 opacity-60" aria-hidden />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>Version history</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {versions.map((version) => (
          <DropdownMenuItem
            key={version.id}
            onSelect={() => select(version.id)}
            className="flex-col items-start gap-1"
          >
            <div className="flex w-full items-center gap-2">
              <Check
                className={cn("size-3.5", version.id === selectedId ? "opacity-100" : "opacity-0")}
                aria-hidden
              />
              <span className="font-medium">v{version.versionNumber}</span>
              {version.isCurrent ? (
                <span className="bg-primary/15 text-primary rounded px-1 py-0.5 text-[10px]">
                  Current
                </span>
              ) : null}
              {version.isApproved ? (
                <span className="bg-success/15 text-success rounded px-1 py-0.5 text-[10px]">
                  Approved
                </span>
              ) : null}
              <span className="text-muted-foreground ml-auto text-[10px]">
                {formatRelativeTime(version.createdAt)}
              </span>
            </div>
            <div className="flex w-full items-center gap-2 pl-5">
              <WorkflowStatusBadge status={version.workflowStatus} />
            </div>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
