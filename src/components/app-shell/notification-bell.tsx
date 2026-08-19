"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { NotificationSummaryDto } from "@/types/workflow-dto";

/**
 * Notification bell in the rail.
 *
 * Polls every 20 seconds while the tab is visible and stops when it is hidden,
 * which is enough for Phase 2 and costs nothing when nobody is looking.
 */

const POLL_INTERVAL_MS = 20_000;

interface NotificationBellProps {
  workspaceId: string;
}

export function NotificationBell({ workspaceId }: NotificationBellProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationSummaryDto[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const page = await apiFetch<{
        items: NotificationSummaryDto[];
        unreadCount: number;
      }>(`/api/notifications?workspaceId=${workspaceId}&limit=12`);
      setItems(page.items);
      setUnreadCount(page.unreadCount);
    } catch {
      // A failed poll is not worth interrupting anyone for.
    }
  }, [workspaceId]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      void refresh();
      timer ??= setInterval(() => void refresh(), POLL_INTERVAL_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    const onVisibility = () => (document.hidden ? stop() : start());
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  async function markRead(notification: NotificationSummaryDto) {
    setItems((current) =>
      current.map((entry) => (entry.id === notification.id ? { ...entry, isRead: true } : entry)),
    );
    setUnreadCount((count) => Math.max(0, count - (notification.isRead ? 0 : 1)));
    await apiFetch(`/api/notifications/${notification.id}`, {
      method: "PATCH",
      body: { isRead: true },
    }).catch(() => undefined);
  }

  async function markAllRead() {
    setIsLoading(true);
    try {
      await apiFetch("/api/notifications/mark-all-read", {
        method: "POST",
        body: { workspaceId },
      });
      await refresh();
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger
            className="text-muted-foreground hover:text-foreground hover:bg-panel-elevated focus-visible:ring-ring relative flex size-9 items-center justify-center rounded-lg transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none"
            aria-label={
              unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"
            }
          >
            <Bell className="size-[18px]" aria-hidden />
            {unreadCount > 0 ? (
              <span className="bg-primary text-primary-foreground absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-semibold">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            ) : null}
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">Notifications</TooltipContent>
      </Tooltip>

      <PopoverContent side="right" align="end" className="w-96 p-0">
        <div className="border-border flex items-center justify-between border-b px-3 py-2">
          <h2 className="text-sm font-medium">Notifications</h2>
          {unreadCount > 0 ? (
            <Button variant="ghost" size="sm" onClick={markAllRead} disabled={isLoading}>
              {isLoading ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <CheckCheck className="size-3.5" aria-hidden />
              )}
              Mark all read
            </Button>
          ) : null}
        </div>

        <div className="max-h-96 overflow-y-auto">
          {items.length === 0 ? (
            <p className="text-muted-foreground px-3 py-8 text-center text-sm">
              Nothing new right now.
            </p>
          ) : (
            <ul className="divide-border divide-y">
              {items.map((notification) => (
                <li key={notification.id}>
                  <button
                    type="button"
                    onClick={async () => {
                      await markRead(notification);
                      setOpen(false);
                      // /videos/{id} resolves to the real path server-side and
                      // re-checks access; a notification never grants it.
                      router.push(notification.href);
                    }}
                    className={cn(
                      "hover:bg-panel-elevated focus-visible:ring-ring w-full px-3 py-2.5 text-left transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none",
                      !notification.isRead && "bg-primary/5",
                    )}
                  >
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {!notification.isRead ? (
                        <span className="bg-primary size-1.5 shrink-0 rounded-full" aria-hidden />
                      ) : null}
                      <span className="truncate">{notification.title}</span>
                    </p>
                    <p className="text-muted-foreground mt-0.5 line-clamp-2 text-xs">
                      {notification.body}
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-[11px]">
                      {formatRelativeTime(notification.createdAt)}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
