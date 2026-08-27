"use client";

import {
  CalendarDays,
  CircleDot,
  FileText,
  HardDrive,
  MessageSquare,
  Star,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The columns the list layout is drawn in.
 *
 * One template, shared by the header and by every row — a folder row and an
 * asset row included. Two lists of widths that have to agree is the classic way
 * a table ends up with headings that no longer sit over their own values, and
 * the rows here are three different components.
 *
 * A grid rather than a real `table` because each row is already an interactive
 * card: it drags, it takes a context menu, it holds its own dialogs. Wrapping
 * that in `tr`/`td` would fight every one of those.
 */
export const ASSET_COLUMNS =
  "grid-cols-[minmax(200px,2fr)_120px_150px_150px_110px_120px_100px_minmax(100px,1fr)_36px]";

/** What a folder row puts in a column that does not apply to it. */
export function NotApplicable() {
  return <span className="text-muted-foreground/50">—</span>;
}

const HEADINGS: Array<{ label: string; icon: LucideIcon }> = [
  { label: "Tên", icon: FileText },
  { label: "Trạng thái", icon: CircleDot },
  { label: "Ngày tải lên", icon: CalendarDays },
  { label: "Người tải", icon: UserRound },
  { label: "Bình luận", icon: MessageSquare },
  { label: "Chấm sao", icon: Star },
  { label: "Dung lượng", icon: HardDrive },
  { label: "Ghi chú", icon: FileText },
];

/**
 * The column headings, sticky so they stay readable down a long project.
 *
 * Drawn once above every group rather than per group: the screenshot repeats
 * the grouping ("2 Folders", "5 Assets") but not the headings, and repeating
 * them would push the first row of each group further from the last.
 */
export function AssetTableHeader({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "sticky top-0 z-10 grid items-center gap-3 border-b border-border bg-background px-1 py-2",
        ASSET_COLUMNS,
        className,
      )}
      data-testid="asset-table-header"
    >
      {HEADINGS.map(({ label, icon: Icon }, index) => (
        <span
          key={label}
          className={cn(
            "flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground",
            // The name column starts past the thumbnail, so its heading lines
            // up with the titles rather than with the pictures.
            index === 0 && "pl-1",
          )}
        >
          <Icon className="size-3.5 shrink-0 opacity-70" aria-hidden />
          <span className="truncate">{label}</span>
        </span>
      ))}
      {/* The row menu has no heading; the cell keeps the columns aligned. */}
      <span aria-hidden />
    </div>
  );
}
