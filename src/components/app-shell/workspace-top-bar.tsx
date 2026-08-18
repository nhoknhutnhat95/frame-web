"use client";

import { Search } from "lucide-react";
import { useShell } from "@/components/app-shell/app-shell";

/** The slim top strip with the centred global search, as on the dashboard. */
export function WorkspaceTopBar() {
  const { openSearch } = useShell();

  return (
    <header className="border-border flex h-12 shrink-0 items-center justify-center border-b px-4">
      <button
        type="button"
        onClick={openSearch}
        className="bg-panel border-border text-muted-foreground hover:border-border-strong hover:text-foreground focus-visible:ring-ring flex h-8 w-full max-w-[420px] items-center gap-2 rounded-lg border px-3 text-sm transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none"
      >
        <Search className="size-3.5 shrink-0" aria-hidden />
        <span className="flex-1 text-left">Search</span>
        <kbd className="text-muted-foreground hidden font-mono text-[10px] sm:inline">Ctrl K</kbd>
      </button>
    </header>
  );
}
