"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch, messageFor } from "@/lib/api-client";
import type { PaginatedDto } from "@/types/dto";

interface LoadMoreProps<T> {
  /** Endpoint including its query string; the cursor is appended. */
  endpoint: string;
  cursor: string | null;
  onLoaded: (items: T[], nextCursor: string | null) => void;
  label?: string;
}

/**
 * Keyset "load more" for the project and asset lists.
 *
 * The server returns `nextCursor` alongside each page; passing it back asks for
 * everything after the last row, which stays correct even if rows are added
 * while the user is paging.
 */
export function LoadMore<T>({ endpoint, cursor, onLoaded, label = "Load more" }: LoadMoreProps<T>) {
  const [isLoading, setIsLoading] = useState(false);

  if (!cursor) return null;

  async function load() {
    setIsLoading(true);
    try {
      const separator = endpoint.includes("?") ? "&" : "?";
      const page = await apiFetch<PaginatedDto<T>>(
        `${endpoint}${separator}cursor=${encodeURIComponent(cursor!)}`,
      );
      onLoaded(page.items, page.nextCursor);
    } catch (error) {
      toast.error(messageFor(error, "Could not load more"));
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div className="flex justify-center pt-6">
      <Button variant="outline" onClick={load} disabled={isLoading}>
        {isLoading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
        {label}
      </Button>
    </div>
  );
}
