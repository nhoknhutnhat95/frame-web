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
  ["Space", "Phát hoặc tạm dừng"],
  ["← / →", "Lùi hoặc tiến 5 giây"],
  ["Shift + ← / →", "Nhích một khung hình"],
  ["M", "Tắt tiếng"],
  ["F", "Toàn màn hình"],
  ["C", "Nhảy vào ô bình luận"],
  ["D", "Bật tắt vẽ"],
  ["Esc", "Thoát vẽ hoặc bỏ chọn"],
  ["[ / ]", "Nội dung trước hoặc sau"],
  ["Ctrl/Cmd + Enter", "Gửi bình luận"],
];

export function HelpDialog() {
  return (
    <Dialog>
      <Tooltip>
        <TooltipTrigger asChild>
          <DialogTrigger
            className="flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label="Trợ giúp và phím tắt"
          >
            <CircleHelp className="size-[18px]" aria-hidden />
          </DialogTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">Trợ giúp</TooltipContent>
      </Tooltip>

      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Về {APP_NAME}</DialogTitle>
          <DialogDescription>
            Tải video lên, xem từng khung hình, và để lại bình luận cùng nét vẽ gắn với mốc thời
            gian.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Phím tắt trình phát</h3>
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
