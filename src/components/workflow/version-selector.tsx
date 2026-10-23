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
import { RelativeTime } from "@/components/common/relative-time";
import { cn } from "@/lib/utils";
import type { DeletedVersionDto, VersionSummaryDto } from "@/types/workflow-dto";

interface VersionSelectorProps {
  versions: VersionSummaryDto[];
  /** Versions taken off the card, listed where they stood (D152). */
  deletedVersions?: DeletedVersionDto[];
  selectedId: string;
}

/** One line of the history: a version that can be opened, or one that went. */
type HistoryRow =
  { kind: "version"; version: VersionSummaryDto } | { kind: "deleted"; version: DeletedVersionDto };

/**
 * Version history picker.
 *
 * Switching version changes the URL, so the server re-renders with that
 * version's comments, annotations and decisions rather than mixing them.
 *
 * A deleted version keeps its place, marked as deleted and not to be opened:
 * v3 straight after v1 reads as a mistake, v2 marked deleted as what happened.
 */
export function VersionSelector({
  versions,
  deletedVersions = [],
  selectedId,
}: VersionSelectorProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selected = versions.find((version) => version.id === selectedId) ?? versions[0];
  const rows: HistoryRow[] = [
    ...versions.map((version) => ({ kind: "version" as const, version })),
    ...deletedVersions.map((version) => ({ kind: "deleted" as const, version })),
  ].sort((a, b) => b.version.versionNumber - a.version.versionNumber);

  if (!selected) return null;

  function select(versionId: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("version", versionId);
    router.push(`?${params.toString()}`, { scroll: false });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-1.5 rounded-lg border border-border bg-panel px-2 py-1 text-xs transition-colors duration-150 hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <History className="size-3.5" aria-hidden />
        <span className="font-medium">v{selected.versionNumber}</span>
        <span className="text-muted-foreground">/{rows.length}</span>
        <ChevronDown className="size-3 opacity-60" aria-hidden />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>Lịch sử phiên bản</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {rows.map((row) =>
          row.kind === "deleted" ? (
            // Not to be opened, but read at full strength: the menu's own
            // fading, over text already muted, left the row barely there.
            <DropdownMenuItem
              key={row.version.id}
              disabled
              className="flex-col items-start gap-1 data-disabled:opacity-100"
            >
              <div className="flex w-full items-center gap-2">
                <span className="size-3.5 shrink-0" aria-hidden />
                <span className="font-medium text-muted-foreground">
                  v{row.version.versionNumber}
                </span>
                <span className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                  Đã xoá
                </span>
                {row.version.deletedAt ? (
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    <RelativeTime value={row.version.deletedAt} />
                  </span>
                ) : null}
              </div>
            </DropdownMenuItem>
          ) : (
            <VersionRow
              key={row.version.id}
              version={row.version}
              isSelected={row.version.id === selectedId}
              onSelect={() => select(row.version.id)}
            />
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A version that can be opened: its number, where it stands, and when. */
function VersionRow({
  version,
  isSelected,
  onSelect,
}: {
  version: VersionSummaryDto;
  isSelected: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem onSelect={onSelect} className="flex-col items-start gap-1">
      <div className="flex w-full items-center gap-2">
        <Check className={cn("size-3.5", isSelected ? "opacity-100" : "opacity-0")} aria-hidden />
        {/* Just the number. Every version in this list is the same kind,
            because a card holds one asset — the kind used to lead here, when
            a card's script and its first cut were both v1. */}
        <span className="font-medium">v{version.versionNumber}</span>
        {version.isCurrent ? (
          <span className="rounded bg-primary/15 px-1 py-0.5 text-[10px] text-primary">
            Hiện tại
          </span>
        ) : null}
        {version.isApproved ? (
          <span className="rounded bg-success/15 px-1 py-0.5 text-[10px] text-success">
            Đã duyệt
          </span>
        ) : null}
        <span className="ml-auto text-[10px] text-muted-foreground">
          <RelativeTime value={version.createdAt} />
        </span>
      </div>
      <div className="flex w-full items-center gap-2 pl-5">
        <WorkflowStatusBadge
          status={version.workflowStatus}
          isBeingRevised={version.isBeingRevised}
        />
      </div>
    </DropdownMenuItem>
  );
}
