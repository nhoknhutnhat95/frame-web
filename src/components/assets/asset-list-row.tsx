"use client";

import Link from "next/link";
import Image from "next/image";
import { Film, MoreHorizontal, Pencil, Trash2, TriangleAlert } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { formatBytes, formatDuration, formatResolution } from "@/lib/format";
import type { AssetActions } from "@/components/assets/asset-card";
import type { AssetDto } from "@/types/dto";

interface AssetListRowProps extends AssetActions {
  asset: AssetDto;
  href: string;
}

const STATUS_LABEL: Record<AssetDto["status"], string> = {
  uploading: "Uploading",
  assembling: "Assembling",
  processing: "Processing",
  ready: "Ready",
  error: "Error",
  deleted: "Deleted",
};

export function AssetListRow({
  asset,
  href,
  onRename,
  onDelete,
  canEdit,
  canDelete,
}: AssetListRowProps) {
  const isReady = asset.status === "ready";
  const isError = asset.status === "error";
  const hasMenu = canEdit || canDelete;

  const content = (
    <>
      <span className="bg-panel-elevated relative h-10 w-16 shrink-0 overflow-hidden rounded-md">
        {asset.posterUrl ? (
          <Image
            src={asset.posterUrl}
            alt=""
            fill
            sizes="64px"
            className="object-cover"
            loading="lazy"
            unoptimized
          />
        ) : (
          <span className="flex size-full items-center justify-center">
            {isError ? (
              <TriangleAlert className="text-destructive size-4" aria-hidden />
            ) : (
              <Film className="text-muted-foreground size-4" aria-hidden />
            )}
          </span>
        )}
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{asset.displayName}</span>
          {/* Status is conveyed by text, not colour alone. */}
          {!isReady ? (
            <Badge variant={isError ? "destructive" : "secondary"} className="text-[10px]">
              {STATUS_LABEL[asset.status]}
            </Badge>
          ) : null}
        </span>
        {isError && asset.errorMessage ? (
          <span className="text-destructive block truncate text-xs">{asset.errorMessage}</span>
        ) : null}
      </span>

      <span className="text-muted-foreground hidden w-20 shrink-0 text-xs sm:block">
        {formatDuration(asset.durationMs)}
      </span>
      <span className="text-muted-foreground hidden w-28 shrink-0 text-xs md:block">
        {formatResolution(asset.width, asset.height)}
      </span>
      <span className="text-muted-foreground hidden w-20 shrink-0 text-xs lg:block">
        {formatBytes(asset.byteSize)}
      </span>
    </>
  );

  return (
    <div className="hover:bg-panel flex items-center gap-4 px-4 py-3 transition-colors duration-150">
      {isReady ? (
        <Link
          href={href}
          className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-4 rounded-lg focus-visible:ring-2 focus-visible:outline-none"
        >
          {content}
        </Link>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-4">{content}</div>
      )}

      {hasMenu ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            className="text-muted-foreground hover:text-foreground hover:bg-panel-elevated focus-visible:ring-ring flex size-7 shrink-0 items-center justify-center rounded-md transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none"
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
  );
}
