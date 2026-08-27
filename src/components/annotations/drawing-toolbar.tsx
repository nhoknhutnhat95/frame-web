"use client";

import {
  ArrowUpRight,
  ChevronLeft,
  Minus,
  PenLine,
  Redo2,
  Square,
  Trash2,
  Undo2,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ANNOTATION_COLORS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { DrawingTool } from "@/hooks/use-drawing";

const TOOLS: Array<{ tool: DrawingTool; label: string; icon: typeof ArrowUpRight }> = [
  { tool: "arrow", label: "Vẽ mũi tên", icon: ArrowUpRight },
  { tool: "line", label: "Vẽ đường thẳng", icon: Minus },
  { tool: "rect", label: "Vẽ hình chữ nhật", icon: Square },
  { tool: "freehand", label: "Vẽ tự do", icon: PenLine },
];

const TOOLBAR_BUTTON =
  "flex size-7 items-center justify-center rounded-md text-white/70 transition-colors duration-150 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-35";

interface DrawingToolbarProps {
  tool: DrawingTool;
  color: string;
  canUndo: boolean;
  canRedo: boolean;
  isEmpty: boolean;
  onToolChange: (tool: DrawingTool) => void;
  onColorChange: (color: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onExit: () => void;
}

/** Floating toolbar shown while drawing, sitting just above the composer. */
export function DrawingToolbar({
  tool,
  color,
  canUndo,
  canRedo,
  isEmpty,
  onToolChange,
  onColorChange,
  onUndo,
  onRedo,
  onClear,
  onExit,
}: DrawingToolbarProps) {
  return (
    <div
      role="toolbar"
      aria-label="Bộ công cụ vẽ"
      // Wraps rather than clipping on a narrow viewport, so every tool stays
      // reachable on a phone.
      className="flex max-w-full flex-wrap items-center justify-center gap-1 rounded-xl border border-border bg-panel-elevated px-2 py-1.5 shadow-lg"
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" onClick={onExit} className={TOOLBAR_BUTTON} aria-label="Thoát vẽ">
            <ChevronLeft className="size-4" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent>Thoát vẽ (Esc)</TooltipContent>
      </Tooltip>

      <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />

      {TOOLS.map(({ tool: value, label, icon: Icon }) => (
        <Tooltip key={value}>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => onToolChange(value)}
              aria-pressed={tool === value}
              aria-label={label}
              className={cn(TOOLBAR_BUTTON, tool === value && "bg-white/15 text-white")}
            >
              <Icon className="size-4" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}

      <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />

      {ANNOTATION_COLORS.map((option) => (
        <Tooltip key={option.value}>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => onColorChange(option.value)}
              aria-pressed={color === option.value}
              aria-label={`Bút ${option.name}`}
              className={cn(
                "flex size-6 items-center justify-center rounded-full transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                color === option.value ? "ring-2 ring-white" : "hover:scale-110",
              )}
            >
              <span
                className="size-3.5 rounded-full"
                style={{ backgroundColor: option.value }}
                aria-hidden
              />
            </button>
          </TooltipTrigger>
          <TooltipContent>{option.name}</TooltipContent>
        </Tooltip>
      ))}

      <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className={TOOLBAR_BUTTON}
            aria-label="Hoàn tác"
          >
            <Undo2 className="size-4" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent>Hoàn tác</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className={TOOLBAR_BUTTON}
            aria-label="Làm lại"
          >
            <Redo2 className="size-4" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent>Làm lại</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onClear}
            disabled={isEmpty}
            className={TOOLBAR_BUTTON}
            aria-label="Xoá nét vẽ"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent>Xoá hết</TooltipContent>
      </Tooltip>
    </div>
  );
}
