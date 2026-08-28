"use client";

import { useState } from "react";
import { Bot, Loader2, User, UserCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/empty-state";
import { apiFetch, messageFor } from "@/lib/api-client";
import { RelativeTime } from "@/components/common/relative-time";
import { toast } from "sonner";
import type { ActivitySummaryDto } from "@/types/workflow-dto";

interface ActivityFeedProps {
  projectId?: string;
  videoId?: string;
  initialItems: ActivitySummaryDto[];
  initialCursor: string | null;
}

/**
 * Activity stream, paged with a cursor.
 *
 * The summary text comes from the server; nothing here interpolates user input
 * into markup.
 */
export function ActivityFeed({
  projectId,
  videoId,
  initialItems,
  initialCursor,
}: ActivityFeedProps) {
  const [items, setItems] = useState(initialItems);
  const [cursor, setCursor] = useState(initialCursor);
  const [isLoading, setIsLoading] = useState(false);

  async function loadMore() {
    if (!cursor) return;
    setIsLoading(true);
    try {
      const params = new URLSearchParams({ cursor });
      if (projectId) params.set("projectId", projectId);
      if (videoId) params.set("videoId", videoId);

      const page = await apiFetch<{ items: ActivitySummaryDto[]; nextCursor: string | null }>(
        `/api/activity?${params.toString()}`,
      );
      setItems((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    } catch (error) {
      toast.error(messageFor(error, "Không tải thêm được hoạt động"));
    } finally {
      setIsLoading(false);
    }
  }

  if (items.length === 0) {
    return (
      <EmptyState
        title="Chưa có hoạt động nào"
        description="Việc tải lên, duyệt và thay đổi thành viên sẽ hiện ở đây."
      />
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <ol className="flex flex-col gap-3">
        {items.map((entry) => {
          const Icon =
            entry.actorType === "system" ? Bot : entry.actorType === "guest" ? UserCircle : User;

          return (
            <li key={entry.id} className="flex items-start gap-2.5">
              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-panel-elevated">
                <Icon className="size-3 text-muted-foreground" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm break-words">{entry.summary}</p>
                <p className="text-xs text-muted-foreground">
                  {entry.actorName} · <RelativeTime value={entry.createdAt} />
                </p>
              </div>
            </li>
          );
        })}
      </ol>

      {cursor ? (
        <div className="flex justify-center pt-5">
          <Button variant="outline" size="sm" onClick={loadMore} disabled={isLoading}>
            {isLoading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Tải thêm
          </Button>
        </div>
      ) : null}
    </div>
  );
}
