"use client";

import Link from "next/link";
import Image from "next/image";
import { Film, MoreHorizontal, Pencil, Play, Trash2, TriangleAlert } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes, formatDuration, formatResolution } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AssetDto } from "@/types/dto";

export interface AssetActions {
  onRename: (asset: AssetDto) => void;
  onDelete: (asset: AssetDto) => void;
  canEdit: boolean;
  canDelete: boolean;
}

interface AssetCardProps extends AssetActions {
  asset: AssetDto;
  href: string;
}

const PROCESSING_STATES = new Set(["uploading", "assembling", "processing"]);

export function AssetCard({ asset, href, onRename, onDelete, canEdit, canDelete }: AssetCardProps) {
  const isProcessing = PROCESSING_STATES.has(asset.status);
  const isError = asset.status === "error";
  const hasMenu = canEdit || canDelete;

  const poster = (
    <div className="bg-panel relative aspect-video w-full overflow-hidden rounded-lg">
      {asset.posterUrl ? (
        <Image
          src={asset.posterUrl}
          alt=""
          fill
          sizes="320px"
          className="object-cover"
          loading="lazy"
          unoptimized
        />
      ) : isProcessing ? (
        <Skeleton className="size-full" />
      ) : (
        <div className="flex size-full items-center justify-center">
          {isError ? (
            <TriangleAlert className="text-destructive size-6" aria-hidden />
          ) : (
            <Film className="text-muted-foreground size-6" aria-hidden />
          )}
        </div>
      )}

      {asset.status === "ready" ? (
        <>
          <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
            <span className="bg-background/80 flex size-10 items-center justify-center rounded-full">
              <Play className="size-4 fill-current" aria-hidden />
            </span>
          </span>
          {asset.durationMs ? (
            <span className="bg-background/85 absolute right-1.5 bottom-1.5 rounded px-1.5 py-0.5 font-mono text-[10px]">
              {formatDuration(asset.durationMs)}
            </span>
          ) : null}
        </>
      ) : null}

      {isProcessing ? (
        <span className="bg-background/85 absolute bottom-1.5 left-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium">
          {asset.status === "processing" ? "Processing" : "Uploading"}
        </span>
      ) : null}
    </div>
  );

  return (
    <article className="group flex flex-col gap-2">
      {asset.status === "ready" ? (
        <Link
          href={href}
          className="focus-visible:ring-ring rounded-lg focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--background)] focus-visible:outline-none"
        >
          {poster}
        </Link>
      ) : (
        poster
      )}

      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={asset.displayName}>
            {asset.displayName}
          </p>
          <p className={cn("truncate text-xs", isError ? "text-destructive" : "text-muted-foreground")}>
            {isError
              ? (asset.errorMessage ?? "This video could not be processed")
              : isProcessing
                ? "Preparing preview…"
                : [
                    formatResolution(asset.width, asset.height),
                    formatBytes(asset.byteSize),
                  ].join(" · ")}
          </p>
        </div>

        {hasMenu ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              className="text-muted-foreground hover:text-foreground hover:bg-panel-elevated focus-visible:ring-ring flex size-6 shrink-0 items-center justify-center rounded-md transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none"
              aria-label={`Actions for ${asset.displayName}`}
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              {canEdit ? (
                <DropdownMenuItem onSelect={() => onRename(asset)}>
                  <Pencil aria-hidden />
                  Rename
                </DropdownMenuItem>
              ) : null}
              {canEdit && canDelete ? <DropdownMenuSeparator /> : null}
              {canDelete ? (
                <DropdownMenuItem variant="destructive" onSelect={() => onDelete(asset)}>
                  <Trash2 aria-hidden />
                  Delete
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </article>
  );
}
