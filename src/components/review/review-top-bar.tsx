"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ShareDialog } from "@/components/share/share-dialog";
import { useShell } from "@/components/app-shell/app-shell";
import { cn } from "@/lib/utils";

interface ReviewTopBarProps {
  projectName: string;
  projectHref: string;
  assetName: string;
  assetId: string;
  position: number;
  total: number;
  previousHref: string | null;
  nextHref: string | null;
  canShare: boolean;
}

const NAV_BUTTON =
  "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-35";

export function ReviewTopBar({
  projectName,
  projectHref,
  assetName,
  assetId,
  position,
  total,
  previousHref,
  nextHref,
  canShare,
}: ReviewTopBarProps) {
  const router = useRouter();
  const { openSearch } = useShell();

  return (
    <header className="border-border flex h-12 shrink-0 items-center gap-3 border-b px-3">
      <Tooltip>
        <TooltipTrigger asChild>
          <Link href={projectHref} className={NAV_BUTTON} aria-label="Back to project">
            <ChevronLeft className="size-4" aria-hidden />
          </Link>
        </TooltipTrigger>
        <TooltipContent>Back to {projectName}</TooltipContent>
      </Tooltip>

      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
        <Link
          href={projectHref}
          className="text-muted-foreground hover:text-foreground shrink-0 transition-colors duration-150"
        >
          {projectName}
        </Link>
        <span className="text-muted-foreground shrink-0">/</span>
        <span className="truncate font-medium" aria-current="page" title={assetName}>
          {assetName}
        </span>
      </nav>

      <div className="flex-1" />

      {total > 1 ? (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => previousHref && router.push(previousHref)}
            disabled={!previousHref}
            className={NAV_BUTTON}
            aria-label="Previous video"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <span className="text-muted-foreground min-w-16 text-center text-xs">
            {position} of {total}
          </span>
          <button
            type="button"
            onClick={() => nextHref && router.push(nextHref)}
            disabled={!nextHref}
            className={NAV_BUTTON}
            aria-label="Next video"
          >
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}

      {canShare ? <ShareDialog assetId={assetId} /> : null}

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={openSearch}
            aria-label="Search"
            className={cn(NAV_BUTTON, "size-8")}
          >
            <Search className="size-4" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent>Search</TooltipContent>
      </Tooltip>
    </header>
  );
}
