"use client";

import { CircleHelp } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { APP_NAME } from "@/lib/constants";

const SHORTCUTS: Array<[string, string]> = [
  ["Space", "Play or pause"],
  ["← / →", "Skip back or forward 5 seconds"],
  ["Shift + ← / →", "Step one frame"],
  ["M", "Mute"],
  ["F", "Fullscreen"],
  ["C", "Focus the comment box"],
  ["D", "Toggle drawing"],
  ["Esc", "Leave drawing or deselect"],
  ["[ / ]", "Previous or next video"],
  ["Ctrl/Cmd + Enter", "Send a comment"],
];

export function HelpDialog() {
  return (
    <Dialog>
      <Tooltip>
        <TooltipTrigger asChild>
          <DialogTrigger
            className="flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label="Help and keyboard shortcuts"
          >
            <CircleHelp className="size-[18px]" aria-hidden />
          </DialogTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">Help</TooltipContent>
      </Tooltip>

      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>About {APP_NAME}</DialogTitle>
          <DialogDescription>
            Upload video, review it frame by frame, and leave time-stamped comments and drawings.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Player shortcuts</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            {SHORTCUTS.map(([keys, description]) => (
              <div key={keys} className="contents">
                <dt className="font-mono text-xs whitespace-nowrap text-muted-foreground">
                  {keys}
                </dt>
                <dd className="text-xs text-foreground">{description}</dd>
              </div>
            ))}
          </dl>
        </div>
      </DialogContent>
    </Dialog>
  );
}
