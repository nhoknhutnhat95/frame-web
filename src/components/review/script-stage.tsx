"use client";

import { useCallback, useMemo, useRef } from "react";
import { FileText, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AssetDto, CommentDto, TextAnchorDto } from "@/types/dto";

/**
 * The stage for something you read.
 *
 * A script has no picture and no length, so what replaces the player is the
 * text itself: the blocks extracted when it was uploaded, rendered in order.
 * Selecting a stretch of it is how a comment gets somewhere to point.
 *
 * The offsets a comment stores are character offsets into a block's plain
 * text, and this is the only place that turns a browser selection into them.
 * The walk below counts text nodes because a block is not always one: as soon
 * as an earlier comment is highlighted inside it, the paragraph is split into
 * several. Reading `anchorOffset` alone would then be an offset into whichever
 * fragment the cursor happened to land in, which is right until the first time
 * anybody comments and silently wrong afterwards.
 */

/** Character offset of a DOM position, counted across the block's text nodes. */
function offsetWithin(block: HTMLElement, node: Node, offset: number): number {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let total = 0;
  let current = walker.nextNode();
  while (current) {
    if (current === node) return total + offset;
    total += current.textContent?.length ?? 0;
    current = walker.nextNode();
  }
  return total;
}

function blockElementFor(node: Node): HTMLElement | null {
  const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  return element?.closest<HTMLElement>("[data-block-index]") ?? null;
}

interface Segment {
  text: string;
  commentId: string | null;
  isSelected: boolean;
}

/**
 * Splits one block's text around the comments anchored inside it.
 *
 * Overlaps are resolved by taking the earliest anchor and skipping anything
 * that starts before the previous one ended: two people highlighting the same
 * sentence should not produce nested marks nobody can read.
 */
export function segmentsFor(
  text: string,
  anchors: Array<{ commentId: string; anchor: TextAnchorDto; isSelected: boolean }>,
): Segment[] {
  const ordered = [...anchors].sort((a, b) => a.anchor.start - b.anchor.start);
  const segments: Segment[] = [];
  let cursor = 0;

  for (const entry of ordered) {
    const start = Math.max(cursor, Math.min(entry.anchor.start, text.length));
    const end = Math.max(start, Math.min(entry.anchor.end, text.length));
    if (end <= start) continue;

    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), commentId: null, isSelected: false });
    }
    segments.push({
      text: text.slice(start, end),
      commentId: entry.commentId,
      isSelected: entry.isSelected,
    });
    cursor = end;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), commentId: null, isSelected: false });
  }
  return segments;
}

const BLOCK_CLASS: Record<string, string> = {
  h1: "mt-6 text-lg font-semibold first:mt-0",
  h2: "mt-5 text-base font-semibold first:mt-0",
  h3: "mt-4 text-sm font-semibold first:mt-0",
  p: "mt-3 text-sm leading-relaxed first:mt-0",
  li: "mt-1.5 ml-5 list-disc text-sm leading-relaxed",
};

export function ScriptStage({
  asset,
  comments,
  selectedCommentId,
  pendingAnchor,
  onAnchorChange,
  onSelectComment,
  canComment,
}: {
  asset: AssetDto;
  comments: CommentDto[];
  selectedCommentId: string | null;
  /** The stretch the reader has just highlighted, before they write anything. */
  pendingAnchor: TextAnchorDto | null;
  onAnchorChange: (anchor: TextAnchorDto | null) => void;
  onSelectComment: (comment: CommentDto) => void;
  canComment: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Memoised because the selection handler closes over it: a fresh array each
  // render would rebuild the handler on every keystroke in the composer.
  const blocks = useMemo(() => asset.scriptBlocks ?? [], [asset.scriptBlocks]);

  const readSelection = useCallback(() => {
    if (!canComment) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      onAnchorChange(null);
      return;
    }

    const range = selection.getRangeAt(0);
    const startBlock = blockElementFor(range.startContainer);
    if (!startBlock || !containerRef.current?.contains(startBlock)) return;

    const blockIndex = Number(startBlock.dataset.blockIndex);
    const blockText = blocks[blockIndex]?.text ?? "";
    const start = offsetWithin(startBlock, range.startContainer, range.startOffset);

    // A selection that runs past this paragraph is kept as the part inside it,
    // rather than silently anchoring to text in a block the comment does not
    // name. The quote below is what gets stored, so nothing claims more than
    // was highlighted.
    const endBlock = blockElementFor(range.endContainer);
    const end =
      endBlock === startBlock
        ? offsetWithin(startBlock, range.endContainer, range.endOffset)
        : blockText.length;

    if (end <= start) {
      onAnchorChange(null);
      return;
    }

    onAnchorChange({
      blockIndex,
      start,
      end,
      quote: blockText.slice(start, end),
    });
  }, [blocks, canComment, onAnchorChange]);

  if (asset.status !== "ready") {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center gap-3 bg-stage">
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
        <p className="text-sm text-muted-foreground">Reading this document…</p>
      </div>
    );
  }

  if (blocks.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-stage px-6 text-center">
        <TriangleAlert className="size-7 text-destructive" aria-hidden />
        <p className="text-base font-medium">This script could not be read</p>
        <p className="max-w-md text-sm text-muted-foreground">
          {asset.errorMessage ?? "The document has no text in it, or it could not be opened."}
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-stage" data-testid="script-stage">
      <div className="mx-auto max-w-3xl px-8 py-10">
        <p className="mb-6 flex items-center gap-2 text-xs text-muted-foreground">
          <FileText className="size-3.5" aria-hidden />
          {asset.displayName}
        </p>

        <div ref={containerRef} onMouseUp={readSelection} onKeyUp={readSelection}>
          {blocks.map((block, index) => {
            const anchors = comments
              .filter((comment) => comment.textAnchor?.blockIndex === index)
              .map((comment) => ({
                commentId: comment.id,
                anchor: comment.textAnchor!,
                isSelected: comment.id === selectedCommentId,
              }));

            // What the reader has highlighted but not yet sent, drawn the same
            // way so the thing they are about to comment on is visible while
            // they type it.
            if (pendingAnchor?.blockIndex === index) {
              anchors.push({ commentId: "pending", anchor: pendingAnchor, isSelected: true });
            }

            const segments = segmentsFor(block.text, anchors);

            return (
              <p
                key={index}
                data-block-index={index}
                className={cn(BLOCK_CLASS[block.type] ?? BLOCK_CLASS.p, "text-foreground")}
              >
                {segments.map((segment, segmentIndex) =>
                  segment.commentId == null ? (
                    <span key={segmentIndex}>{segment.text}</span>
                  ) : (
                    <mark
                      key={segmentIndex}
                      data-comment-id={segment.commentId}
                      onClick={() => {
                        const found = comments.find((item) => item.id === segment.commentId);
                        if (found) onSelectComment(found);
                      }}
                      className={cn(
                        "rounded-sm bg-transparent px-0.5",
                        segment.isSelected
                          ? "bg-warning/40 text-foreground"
                          : "bg-warning/15 text-foreground hover:bg-warning/25",
                        segment.commentId !== "pending" && "cursor-pointer",
                      )}
                    >
                      {segment.text}
                    </mark>
                  ),
                )}
              </p>
            );
          })}
        </div>
      </div>
    </div>
  );
}
