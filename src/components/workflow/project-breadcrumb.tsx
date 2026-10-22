import Link from "next/link";
import { ChevronRight, Home } from "lucide-react";

/**
 * Dự án › the project, at the top of a project's page.
 *
 * The first step was the workspace's name until workspaces went, and the link
 * stayed with nothing in it: a bare `›` that led back to the projects list for
 * anyone who happened to click the gap. It says where it goes now — in words
 * from a tablet up, and on a phone as the rail's own picture for the same page,
 * since the row beside it has no room left for them.
 */
export function ProjectBreadcrumb({ projectName }: { projectName: string }) {
  return (
    <nav aria-label="Đường dẫn" className="flex min-w-0 items-center gap-1.5 text-sm">
      <Link
        href="/projects"
        aria-label="Dự án"
        className="flex shrink-0 items-center rounded-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Home className="size-3.5 sm:hidden" aria-hidden />
        <span className="hidden sm:inline">Dự án</span>
      </Link>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="truncate font-medium" aria-current="page">
        {projectName}
      </span>
    </nav>
  );
}
