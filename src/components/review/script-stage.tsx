"use client";

import { useCallback, useEffect, useRef } from "react";
import { FileText, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AssetDto, CommentDto, TextAnchorDto } from "@/types/dto";

/**
 * A script, rendered as the Word document it is, and commentable by highlight.
 *
 * The document is drawn by `docx-preview` from the original file: pages, fonts,
 * spacing, tables and images, rather than the plain text a semantic converter
 * leaves behind. That is the point of it — a script's shape carries meaning,
 * and reviewers were reading a flattened version of what somebody wrote.
 *
 * Everything here is imperative on purpose. The rendered document is not
 * React's to own: `docx-preview` writes that DOM, and highlights are applied
 * into it by splitting text nodes. Keeping a copy in React state would mean two
 * sources of truth for the same paragraphs.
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

/** Every paragraph the document renders, in reading order. */
function blocksIn(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>("p, h1, h2, h3, h4, h5, h6")].filter(
    (element) => (element.textContent ?? "").trim().length > 0,
  );
}

interface Anchor {
  commentId: string;
  start: number;
  end: number;
  isSelected: boolean;
}

/**
 * Wraps the commented stretches of one paragraph in mark elements.
 *
 * The text nodes are collected fresh for each anchor, because wrapping one
 * rearranges the list a walker would otherwise be halfway through. Overlaps
 * clip rather than nest: two people highlighting the same sentence produce
 * adjacent marks, not marks inside marks.
 */
function highlight(block: HTMLElement, anchors: Anchor[]): void {
  const ordered = [...anchors].sort((a, b) => a.start - b.start);
  let taken = 0;

  for (const anchor of ordered) {
    const from = Math.max(taken, anchor.start);
    const to = anchor.end;
    if (to <= from) continue;
    taken = to;

    const nodes: Text[] = [];
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      nodes.push(node as Text);
    }

    let offset = 0;
    for (const node of nodes) {
      const length = node.data.length;
      const nodeStart = offset;
      offset += length;
      if (nodeStart >= to || offset <= from) continue;

      const localStart = Math.max(0, from - nodeStart);
      const localEnd = Math.min(length, to - nodeStart);
      const target = localStart > 0 ? node.splitText(localStart) : node;
      if (localEnd - localStart < target.data.length) target.splitText(localEnd - localStart);

      const mark = document.createElement("mark");
      mark.dataset.commentId = anchor.commentId;
      mark.className = cn(
        "rounded-sm px-0.5 text-inherit",
        anchor.isSelected ? "bg-warning/50" : "bg-warning/25",
        anchor.commentId !== "pending" && "cursor-pointer",
      );
      target.replaceWith(mark);
      mark.appendChild(target);
    }
  }
}

/** Exposed for the tests: cutting a highlight into markup somebody else wrote. */
export const highlightForTest = highlight;

export function ScriptStage({
  asset,
  comments,
  selectedCommentId,
  pendingAnchor,
  onAnchorChange,
  onSelectComment,
  canComment,
  zoom = 1,
  compact = false,
}: {
  asset: AssetDto;
  comments: CommentDto[];
  selectedCommentId: string | null;
  /** The stretch the reader has just highlighted, before they write anything. */
  pendingAnchor: TextAnchorDto | null;
  onAnchorChange: (anchor: TextAnchorDto | null) => void;
  onSelectComment: (comment: CommentDto) => void;
  canComment: boolean;
  /**
   * How large to draw the page, as a multiple of the size that fits.
   *
   * At 1 the page is drawn at its natural size, or shrunk to the width
   * available when there is not room for it — never enlarged, so a document on
   * a wide screen looks exactly as it was written. Above 1 it is drawn larger
   * and the reader pans, which is what the zoom controls ask for.
   */
  zoom?: number;
  /** Tighter, and without the file name: a panel says that in its own header. */
  compact?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  /** The page's width before anything scaled it, measured once per render. */
  const naturalRef = useRef(0);
  /** Each paragraph as the renderer left it, so highlights can be undone. */
  const cleanRef = useRef<string[]>([]);
  /**
   * The marking pass, so the render can run it the moment it finishes.
   *
   * Comments usually arrive before the document does. Without this the pass
   * that draws them had already run and returned early, and a page opened on a
   * comment showed none of them until something else changed.
   */
  const applyRef = useRef<() => void>(() => {});
  /** The same, for the sizing pass: a page cannot be fitted before it exists. */
  const zoomRef = useRef<() => void>(() => {});
  /** The comment last scrolled to, so typing does not keep yanking the page. */
  const scrolledToRef = useRef<string | null>(null);

  const assetId = asset.id;
  const isReady = asset.status === "ready";

  /**
   * Draws the page at a size that fits what is holding it.
   *
   * `zoom` rather than `transform: scale`, because a transform leaves the
   * layout box at full size — the panel would keep a page-height of empty room
   * below a document drawn half that tall, and scroll to nothing.
   *
   * The natural width is measured with the scaling off and then kept: reading
   * it back afterwards would return the scaled figure and every pass would
   * shrink the page again.
   */
  const applyZoom = useCallback(() => {
    const container = containerRef.current;
    const wrapper = container?.querySelector<HTMLElement>(".docx-wrapper");
    const page = wrapper?.querySelector<HTMLElement>("section.docx");
    if (!container || !wrapper || !page) return;

    if (naturalRef.current === 0) {
      wrapper.style.zoom = "1";
      const box = getComputedStyle(wrapper);
      const padding = parseFloat(box.paddingLeft) + parseFloat(box.paddingRight);
      naturalRef.current = page.offsetWidth + padding;
    }

    const available = container.clientWidth;
    if (naturalRef.current === 0 || available === 0) return;

    // Never enlarged on its own: a document with room to spare is drawn the
    // size it was written, and only the reader asks for more than that.
    wrapper.style.zoom = String(zoom * Math.min(1, available / naturalRef.current));
  }, [zoom]);

  /** Re-fitted whenever what holds it changes width — a drag, or the window. */
  useEffect(() => {
    // Kept here rather than written during render, so the render effect can
    // reach the current one the moment a document finishes drawing.
    zoomRef.current = applyZoom;
    applyZoom();
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(() => applyZoom());
    observer.observe(container);
    return () => observer.disconnect();
  }, [applyZoom]);

  useEffect(() => {
    if (!isReady) return;
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;

    void (async () => {
      try {
        const response = await fetch(`/api/assets/${assetId}/download`);
        if (!response.ok) throw new Error(`Could not load the document (${response.status})`);
        const blob = await response.blob();
        if (cancelled) return;

        // Imported here, and only for a script: the renderer and its zip reader
        // are a large dependency to put in the bundle of every other page.
        const { renderAsync } = await import("docx-preview");
        if (cancelled) return;

        container.replaceChildren();
        await renderAsync(blob, container, undefined, {
          className: "docx",
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: true,
          breakPages: true,
          useBase64URL: true,
        });
        if (cancelled) return;

        cleanRef.current = blocksIn(container).map((block, index) => {
          block.dataset.blockIndex = String(index);
          return block.innerHTML;
        });
        container.dataset.rendered = "true";
        naturalRef.current = 0;
        zoomRef.current();
        applyRef.current();
      } catch (error) {
        if (cancelled) return;
        container.replaceChildren();
        const message = document.createElement("p");
        message.className = "p-8 text-center text-sm text-destructive";
        message.textContent =
          error instanceof Error ? error.message : "Could not open this document.";
        container.appendChild(message);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [assetId, isReady]);

  // Re-applied from scratch every time: applying on top of the last set is how
  // a paragraph ends up wrapped twice.
  useEffect(() => {
    const apply = () => {
      const container = containerRef.current;
      if (!container || container.dataset.rendered !== "true") return;

      const byBlock = new Map<number, Anchor[]>();
      const add = (blockIndex: number, anchor: Anchor) => {
        const list = byBlock.get(blockIndex) ?? [];
        list.push(anchor);
        byBlock.set(blockIndex, list);
      };

      for (const comment of comments) {
        const anchor = comment.textAnchor;
        if (!anchor) continue;
        add(anchor.blockIndex, {
          commentId: comment.id,
          start: anchor.start,
          end: anchor.end,
          isSelected: comment.id === selectedCommentId,
        });
      }

      if (pendingAnchor) {
        add(pendingAnchor.blockIndex, {
          commentId: "pending",
          start: pendingAnchor.start,
          end: pendingAnchor.end,
          isSelected: true,
        });
      }

      blocksIn(container).forEach((block, index) => {
        const clean = cleanRef.current[index];
        if (clean === undefined) return;
        block.innerHTML = clean;
        const anchors = byBlock.get(index);
        if (anchors && anchors.length > 0) highlight(block, anchors);
      });

      // Bring the chosen one into view, once per choice. The pass also runs
      // while somebody types a comment, and scrolling on every keystroke would
      // drag the document out from under them.
      if (selectedCommentId && selectedCommentId !== scrolledToRef.current) {
        // Travelled, not jumped: a page that arrives somewhere else instantly
        // leaves the reader working out where they are. Unless they have asked
        // the system for less motion, in which case the journey is the problem.
        const stillness = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        container
          .querySelector(`[data-comment-id="${CSS.escape(selectedCommentId)}"]`)
          // `nearest` so a highlight already on screen stays where it is: this
          // is for finding the passage, not for recentring the page on it.
          ?.scrollIntoView({ behavior: stillness ? "auto" : "smooth", block: "nearest" });
      }
      scrolledToRef.current = selectedCommentId;
    };

    applyRef.current = apply;
    apply();
  }, [comments, selectedCommentId, pendingAnchor]);

  const readSelection = useCallback(() => {
    if (!canComment) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      onAnchorChange(null);
      return;
    }

    const range = selection.getRangeAt(0);
    const blockOf = (node: Node) => {
      const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
      return element?.closest<HTMLElement>("[data-block-index]") ?? null;
    };

    const startBlock = blockOf(range.startContainer);
    if (!startBlock || !containerRef.current?.contains(startBlock)) return;

    const blockIndex = Number(startBlock.dataset.blockIndex);
    const blockText = startBlock.textContent ?? "";
    const start = offsetWithin(startBlock, range.startContainer, range.startOffset);

    // A selection that runs past this paragraph is kept as the part inside it,
    // rather than silently anchoring to text in a block the comment does not
    // name. The quote below is what gets stored, so nothing claims more than
    // was highlighted.
    const endBlock = blockOf(range.endContainer);
    const end =
      endBlock === startBlock
        ? offsetWithin(startBlock, range.endContainer, range.endOffset)
        : blockText.length;

    if (end <= start) {
      onAnchorChange(null);
      return;
    }

    onAnchorChange({ blockIndex, start, end, quote: blockText.slice(start, end) });
  }, [canComment, onAnchorChange]);

  const onClick = useCallback(
    (event: React.MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const id = target?.closest<HTMLElement>("[data-comment-id]")?.dataset.commentId;
      if (!id || id === "pending") return;
      const found = comments.find((comment) => comment.id === id);
      if (found) onSelectComment(found);
    },
    [comments, onSelectComment],
  );

  if (!isReady) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center gap-3 bg-stage">
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
        <p className="text-sm text-muted-foreground">Reading this document…</p>
      </div>
    );
  }

  if (asset.errorMessage) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-stage px-6 text-center">
        <TriangleAlert className="size-7 text-destructive" aria-hidden />
        <p className="text-base font-medium">This script could not be read</p>
        <p className="max-w-md text-sm text-muted-foreground">{asset.errorMessage}</p>
      </div>
    );
  }

  return (
    // Both ways: at a zoom past what fits, the reader pans to the rest of the
    // line rather than losing it off the edge.
    <div className="min-h-0 flex-1 overflow-auto bg-stage" data-testid="script-stage">
      <div className={cn("mx-auto max-w-4xl", compact ? "px-3 py-4" : "px-8 py-10")}>
        {compact ? null : (
          <p className="mb-6 flex items-center gap-2 text-xs text-muted-foreground">
            <FileText className="size-3.5" aria-hidden />
            {asset.displayName}
          </p>
        )}

        <div ref={containerRef} onMouseUp={readSelection} onKeyUp={readSelection} onClick={onClick}>
          <div className="flex items-center justify-center gap-3 py-16">
            <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
            <p className="text-sm text-muted-foreground">Opening the document…</p>
          </div>
        </div>
      </div>
    </div>
  );
}
