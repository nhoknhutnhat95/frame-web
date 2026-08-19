"use client";

import { useState } from "react";
import { Bot, Loader2, User, UserCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/empty-state";
import { apiFetch, messageFor } from "@/lib/api-client";
import { formatRelativeTime } from "@/lib/format";
import { toast } from "sonner";
import type { ActivitySummaryDto } from "@/types/workflow-dto";

interface ActivityFeedProps {
  workspaceId: string;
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
  workspaceId,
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
      const params = new URLSearchParams({ workspaceId, cursor });
      if (projectId) params.set("projectId", projectId);
      if (videoId) params.set("videoId", videoId);

      const page = await apiFetch<{ items: ActivitySummaryDto[]; nextCursor: string | null }>(
        `/api/activity?${params.toString()}`,
      );
      setItems((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    } catch (error) {
      toast.error(messageFor(error, "Could not load more activity"));
    } finally {
      setIsLoading(false);
    }
  }

  if (items.length === 0) {
    return (
      <EmptyState
        title="No activity yet"
        description="Uploads, reviews and membership changes appear here."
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
              <span className="bg-panel-elevated mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full">
                <Icon className="text-muted-foreground size-3" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm break-words">{entry.summary}</p>
                <p className="text-muted-foreground text-xs">
                  {entry.actorName} · {formatRelativeTime(entry.createdAt)}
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
            Load more
          </Button>
        </div>
      ) : null}
    </div>
  );
}
