"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { IconRail } from "@/components/app-shell/icon-rail";
import { GlobalSearchDialog } from "@/components/app-shell/global-search-dialog";
import { UploadTargetDialog } from "@/components/upload/upload-target-dialog";
import type { ProjectDto } from "@/types/dto";

interface ShellActions {
  openSearch: () => void;
  openUpload: () => void;
  canUpload: boolean;
}

const ShellContext = createContext<ShellActions | null>(null);

/** Lets any descendant (top bars, empty states) trigger the shell dialogs. */
export function useShell(): ShellActions {
  const context = useContext(ShellContext);
  if (!context) throw new Error("useShell must be used inside AppShell");
  return context;
}

interface AppShellProps {
  user: { name: string; email: string };
  /** Projects usable as upload targets; empty hides the rail upload action. */
  uploadTargets: ProjectDto[];
  /** Administers the installation, so the rail offers the way in. */
  canAdminister?: boolean;
  children: React.ReactNode;
}

/**
 * Desktop chrome: a fixed rail on the left and the routed content beside it.
 * Each page supplies its own header, because the dashboard and the review
 * screen need different top bars.
 */
export function AppShell({ user, uploadTargets, canAdminister, children }: AppShellProps) {
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);

  const openSearch = useCallback(() => setIsSearchOpen(true), []);
  const openUpload = useCallback(() => setIsUploadOpen(true), []);
  const canUpload = uploadTargets.length > 0;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setIsSearchOpen((open) => !open);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const actions = useMemo<ShellActions>(
    () => ({ openSearch, openUpload, canUpload }),
    [openSearch, openUpload, canUpload],
  );

  return (
    <ShellContext.Provider value={actions}>
      <div className="flex h-svh overflow-hidden">
        <IconRail
          user={user}
          canAdminister={canAdminister}
          homeHref={`/projects`}
          dashboardHref={`/dashboard`}
          onOpenSearch={openSearch}
          onOpenUpload={canUpload ? openUpload : undefined}
        />

        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>

      <GlobalSearchDialog
        open={isSearchOpen}
        onOpenChange={setIsSearchOpen}
      />
      <UploadTargetDialog
        open={isUploadOpen}
        onOpenChange={setIsUploadOpen}
        projects={uploadTargets}
      />
    </ShellContext.Provider>
  );
}
