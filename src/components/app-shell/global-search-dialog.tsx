"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Film, FolderOpen, Loader2 } from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { apiFetch } from "@/lib/api-client";
import { formatDuration } from "@/lib/format";
import type { SearchResultsDto } from "@/types/dto";

const EMPTY: SearchResultsDto = { projects: [], assets: [] };
const DEBOUNCE_MS = 300;

interface SearchBodyProps {
  onNavigate: (href: string) => void;
}

/**
 * Mounted only while the dialog is open, so state starts clean on each open
 * without a reset effect.
 */
function SearchBody({ onNavigate }: SearchBodyProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResultsDto>(EMPTY);
  const [isLoading, setIsLoading] = useState(false);

  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length === 0) return;

    const controller = new AbortController();
    let cancelled = false;

    const timer = setTimeout(async () => {
      setIsLoading(true);
      try {
        const data = await apiFetch<SearchResultsDto>(
          `/api/search?q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal },
        );
        if (!cancelled) setResults(data);
      } catch {
        // A cancelled or failed search falls back to the empty state.
        if (!cancelled) setResults(EMPTY);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  // With no query there is nothing to show, whatever the last response held.
  const visible = trimmed.length === 0 ? EMPTY : results;
  const hasResults = visible.projects.length > 0 || visible.assets.length > 0;

  return (
    // Results arrive already ranked by the server, so cmdk must not re-filter.
    <Command shouldFilter={false}>
      <CommandInput
        placeholder="Search projects and assets…"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        {trimmed.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            Start typing to search your projects.
          </div>
        ) : null}

        {trimmed.length > 0 && isLoading && !hasResults ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Searching…
          </div>
        ) : null}

        {trimmed.length > 0 && !isLoading && !hasResults ? (
          <CommandEmpty>No matches for “{trimmed}”.</CommandEmpty>
        ) : null}

        {visible.projects.length > 0 ? (
          <CommandGroup heading="Projects">
            {visible.projects.map((project) => (
              <CommandItem
                key={project.id}
                value={`project-${project.id}`}
                onSelect={() => onNavigate(`/projects/${project.id}`)}
              >
                <FolderOpen aria-hidden />
                <span className="truncate">{project.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {visible.assets.length > 0 ? (
          <CommandGroup heading="Assets">
            {visible.assets.map((asset) => (
              <CommandItem
                key={asset.id}
                value={`asset-${asset.id}`}
                onSelect={() =>
                  onNavigate(
                    `/projects/${asset.projectId}/videos/${asset.id}`,
                  )
                }
              >
                <Film aria-hidden />
                <span className="truncate">{asset.displayName}</span>
                {asset.durationMs ? (
                  <span className="ml-auto text-xs text-muted-foreground">
                    {formatDuration(asset.durationMs)}
                  </span>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
      </CommandList>
    </Command>
  );
}

interface GlobalSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function GlobalSearchDialog({ open, onOpenChange }: GlobalSearchDialogProps) {
  const router = useRouter();

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search"
      description="Find projects and assets you have access to"
    >
      <SearchBody
        onNavigate={(href) => {
          onOpenChange(false);
          router.push(href);
        }}
      />
    </CommandDialog>
  );
}
