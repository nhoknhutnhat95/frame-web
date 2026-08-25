"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownUp, Check, ListFilter, MessageSquareDashed, Search, X } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CommentItem } from "@/components/comments/comment-item";
import { cn } from "@/lib/utils";
import type { TimeFormat } from "@/lib/constants";
import type { CommentFilter, CommentSort } from "@/schemas/comment";
import type { AssetDto, CommentDto } from "@/types/dto";
import { capabilitiesOf, mediaKindOf } from "@/lib/media-kind";

const SORT_LABEL: Record<CommentSort, string> = {
  timeline: "Timeline order",
  newest: "Newest first",
};

const FILTER_LABEL: Record<CommentFilter, string> = {
  all: "All comments",
  open: "Open only",
};

interface CommentsPanelProps {
  asset: AssetDto;
  comments: CommentDto[];
  timeFormat: TimeFormat;
  selectedCommentId: string | null;
  sort: CommentSort;
  filter: CommentFilter;
  isReadOnly?: boolean;
  onSortChange: (sort: CommentSort) => void;
  onFilterChange: (filter: CommentFilter) => void;
  onSelect: (comment: CommentDto) => void;
  onEdit: (comment: CommentDto, body: string) => Promise<void>;
  onDelete: (comment: CommentDto) => void;
  onToggleResolve: (comment: CommentDto) => void;
}

export function CommentsPanel({
  asset,
  comments,
  timeFormat,
  selectedCommentId,
  sort,
  filter,
  isReadOnly,
  onSortChange,
  onFilterChange,
  onSelect,
  onEdit,
  onDelete,
  onToggleResolve,
}: CommentsPanelProps) {
  const [query, setQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const visible = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return comments;
    return comments.filter(
      (comment) =>
        comment.body.toLowerCase().includes(trimmed) ||
        comment.author.name.toLowerCase().includes(trimmed),
    );
  }, [comments, query]);

  // Bring the selected comment into view when it is chosen from the timeline.
  useEffect(() => {
    if (!selectedCommentId || !listRef.current) return;
    const element = listRef.current.querySelector(`[data-comment-id="${selectedCommentId}"]`);
    element?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedCommentId]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-3">
        {isSearching ? (
          <>
            <Input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search comments…"
              aria-label="Search comments"
              className="h-7 flex-1 text-sm"
            />
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setIsSearching(false);
              }}
              aria-label="Close comment search"
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-4" aria-hidden />
            </button>
          </>
        ) : (
          <>
            <h2 className="flex-1 truncate text-sm font-medium">
              {FILTER_LABEL[filter]}
              <span className="ml-1.5 font-normal text-muted-foreground">{visible.length}</span>
            </h2>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => setIsSearching(true)}
                  aria-label="Search comments"
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <Search className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>Search</TooltipContent>
            </Tooltip>

            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger
                    aria-label="Filter comments"
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <ListFilter className="size-4" aria-hidden />
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>Filter</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Show</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {(Object.keys(FILTER_LABEL) as CommentFilter[]).map((option) => (
                  <DropdownMenuItem key={option} onSelect={() => onFilterChange(option)}>
                    <Check
                      className={cn("size-4", filter === option ? "opacity-100" : "opacity-0")}
                      aria-hidden
                    />
                    {FILTER_LABEL[option]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger
                    aria-label="Sort comments"
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <ArrowDownUp className="size-4" aria-hidden />
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>Sort</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Sort by</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {(Object.keys(SORT_LABEL) as CommentSort[]).map((option) => (
                  <DropdownMenuItem key={option} onSelect={() => onSortChange(option)}>
                    <Check
                      className={cn("size-4", sort === option ? "opacity-100" : "opacity-0")}
                      aria-hidden
                    />
                    {SORT_LABEL[option]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>

      <div ref={listRef} className="min-h-0 flex-1 scrollbar-thin overflow-y-auto">
        {visible.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <MessageSquareDashed className="size-8 text-muted-foreground" aria-hidden />
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">
                {query.trim() ? "No matching comments" : "No comments yet"}
              </p>
              <p className="text-xs text-muted-foreground">
                {query.trim()
                  ? "Try a different search."
                  : isReadOnly
                    ? "Comments left here will appear in this panel."
                    : capabilitiesOf(mediaKindOf(asset)).hasTimeline
                      ? "Pause where you want feedback and leave the first note."
                      : "Draw on the part you want to talk about, or just leave a note."}
              </p>
            </div>
          </div>
        ) : (
          visible.map((comment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              asset={asset}
              timeFormat={timeFormat}
              isSelected={comment.id === selectedCommentId}
              isReadOnly={isReadOnly}
              onSelect={onSelect}
              onEdit={onEdit}
              onDelete={onDelete}
              onToggleResolve={onToggleResolve}
            />
          ))
        )}
      </div>
    </div>
  );
}
