"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { RelativeTime } from "@/components/common/relative-time";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { cn } from "@/lib/utils";
import type { NotificationSummaryDto } from "@/types/workflow-dto";

/**
 * Notification bell in the rail.
 *
 * Polls every 20 seconds while the tab is visible and stops when it is hidden,
 * which is enough for Phase 2 and costs nothing when nobody is looking.
 *
 * What arrives while the app is open is also said once, as a toast in the
 * bottom-right corner that goes by itself — a number on a bell in the rail is
 * easy to miss. What was already waiting when the page opened is not: that is
 * the bell's to show, not a burst of toasts every time the app is opened.
 */

const POLL_INTERVAL_MS = 20_000;

/** How long a new notification's toast stays before it goes by itself. */
export const NOTIFICATION_TOAST_MS = 6_000;

/** More than this many at once arrive as one toast rather than a stack. */
export const TOASTS_ONE_BY_ONE = 3;

export function NotificationBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationSummaryDto[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  // Every notification already shown or already said. Null until the first
  // answer, which only fills it: nothing that was waiting is announced.
  const known = useRef<Set<string> | null>(null);

  const markRead = useCallback(async (notification: NotificationSummaryDto) => {
    setItems((current) =>
      current.map((entry) => (entry.id === notification.id ? { ...entry, isRead: true } : entry)),
    );
    setUnreadCount((count) => Math.max(0, count - (notification.isRead ? 0 : 1)));
    await apiFetch(`/api/notifications/${notification.id}`, {
      method: "PATCH",
      body: { isRead: true },
    }).catch(() => undefined);
  }, []);

  const openNotification = useCallback(
    async (notification: NotificationSummaryDto) => {
      await markRead(notification);
      setOpen(false);
      // /videos/{id} resolves to the real path server-side and re-checks
      // access; a notification never grants it.
      router.push(notification.href);
    },
    [markRead, router],
  );

  /** Says what is new since the last answer, once, oldest first. */
  const announce = useCallback(
    (latest: NotificationSummaryDto[]) => {
      if (known.current == null) {
        known.current = new Set(latest.map((notification) => notification.id));
        return;
      }
      const seen = known.current;
      const fresh = latest
        .filter((notification) => !notification.isRead && !seen.has(notification.id))
        .reverse();
      for (const notification of latest) seen.add(notification.id);
      if (fresh.length === 0) return;

      if (fresh.length > TOASTS_ONE_BY_ONE) {
        toast(`${fresh.length} thông báo mới`, {
          description: "Mở chuông để xem từng cái.",
          icon: <Bell className="size-4" aria-hidden />,
          duration: NOTIFICATION_TOAST_MS,
          action: { label: "Xem", onClick: () => setOpen(true) },
        });
        return;
      }
      for (const notification of fresh) {
        toast(notification.title, {
          id: `notification-${notification.id}`,
          description: notification.body,
          icon: <Bell className="size-4" aria-hidden />,
          duration: NOTIFICATION_TOAST_MS,
          action: { label: "Xem", onClick: () => void openNotification(notification) },
        });
      }
    },
    [openNotification],
  );

  const refresh = useCallback(async () => {
    try {
      const page = await apiFetch<{
        items: NotificationSummaryDto[];
        unreadCount: number;
      }>(`/api/notifications?limit=12`);
      setItems(page.items);
      setUnreadCount(page.unreadCount);
      announce(page.items);
    } catch {
      // A failed poll is not worth interrupting anyone for.
    }
  }, [announce]);

  useVisiblePoll(refresh, POLL_INTERVAL_MS);

  async function markAllRead() {
    setIsLoading(true);
    try {
      await apiFetch("/api/notifications/mark-all-read", {
        method: "POST",
        body: {},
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
            className="relative flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label={unreadCount > 0 ? `Thông báo, ${unreadCount} chưa đọc` : "Thông báo"}
          >
            <Bell className="size-[18px]" aria-hidden />
            {unreadCount > 0 ? (
              <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-primary-foreground">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            ) : null}
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">Thông báo</TooltipContent>
      </Tooltip>

      <PopoverContent side="right" align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <h2 className="text-sm font-medium">Thông báo</h2>
          {unreadCount > 0 ? (
            <Button variant="ghost" size="sm" onClick={markAllRead} disabled={isLoading}>
              {isLoading ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <CheckCheck className="size-3.5" aria-hidden />
              )}
              Đánh dấu đã đọc hết
            </Button>
          ) : null}
        </div>

        <div className="max-h-96 overflow-y-auto">
          {items.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">Chưa có gì mới.</p>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((notification) => (
                <li key={notification.id}>
                  <button
                    type="button"
                    onClick={() => void openNotification(notification)}
                    className={cn(
                      "w-full px-3 py-2.5 text-left transition-colors duration-150 hover:bg-panel-elevated focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      !notification.isRead && "bg-primary/5",
                    )}
                  >
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {!notification.isRead ? (
                        <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                      ) : null}
                      <span className="truncate">{notification.title}</span>
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {notification.body}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      <RelativeTime value={notification.createdAt} />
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
