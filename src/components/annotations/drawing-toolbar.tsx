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
  { tool: "arrow", label: "Draw Arrow", icon: ArrowUpRight },
  { tool: "line", label: "Draw Line", icon: Minus },
  { tool: "rect", label: "Draw Rectangle", icon: Square },
  { tool: "freehand", label: "Draw Freehand", icon: PenLine },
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
      aria-label="Drawing tools"
      // Wraps rather than clipping on a narrow viewport, so every tool stays
      // reachable on a phone.
      className="flex max-w-full flex-wrap items-center justify-center gap-1 rounded-xl border border-border bg-panel-elevated px-2 py-1.5 shadow-lg"
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onExit}
            className={TOOLBAR_BUTTON}
            aria-label="Exit drawing"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent>Exit drawing (Esc)</TooltipContent>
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
              aria-label={`${option.name} pen`}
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
            aria-label="Undo"
          >
            <Undo2 className="size-4" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent>Undo</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className={TOOLBAR_BUTTON}
            aria-label="Redo"
          >
            <Redo2 className="size-4" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent>Redo</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onClear}
            disabled={isEmpty}
            className={TOOLBAR_BUTTON}
            aria-label="Clear drawing"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent>Clear</TooltipContent>
      </Tooltip>
    </div>
  );
}
