/**
 * Turning a picked directory into folders and uploads.
 *
 * A directory picker hands back a flat list of files, each carrying the path it
 * had on disk in `webkitRelativePath`. Rebuilding the shape from that is the
 * whole job: which folders have to exist, in what order, and which file belongs
 * in each.
 *
 * Kept free of network calls so the tree-building can be asserted directly —
 * it is the part that silently puts files in the wrong place when it is wrong.
 */

export interface PlannedUpload {
  file: File;
  /** Directory path relative to where the pick landed. Empty means right there. */
  folderPath: string;
}

export interface DirectoryPlan {
  /** Every directory that has to exist, parents always before their children. */
  folderPaths: string[];
  files: PlannedUpload[];
  /** Files left behind because they are not video. */
  skipped: number;
}

/** The path a file sat in, relative to the directory that was picked. */
function directoryOf(file: File): string {
  const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  if (!relative) return "";
  const segments = relative.split("/").filter(Boolean);
  // The last segment is the file itself.
  return segments.slice(0, -1).join("/");
}

export function planDirectoryUpload(
  files: readonly File[],
  isAccepted: (file: File) => boolean,
): DirectoryPlan {
  const accepted = files.filter(isAccepted);
  const planned: PlannedUpload[] = accepted.map((file) => ({
    file,
    folderPath: directoryOf(file),
  }));

  // Only folders that end up holding something, at any depth. An empty
  // subdirectory of stills is not worth a folder nobody asked for.
  const needed = new Set<string>();
  for (const entry of planned) {
    const segments = entry.folderPath.split("/").filter(Boolean);
    for (let depth = 1; depth <= segments.length; depth += 1) {
      needed.add(segments.slice(0, depth).join("/"));
    }
  }

  return {
    // Shallowest first, so a parent always exists before its child is created.
    folderPaths: [...needed].sort(
      (a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b),
    ),
    files: planned,
    skipped: files.length - accepted.length,
  };
}

/** Splits a path into its parent path and its own name. */
export function splitPath(path: string): { parentPath: string; name: string } {
  const segments = path.split("/").filter(Boolean);
  return {
    parentPath: segments.slice(0, -1).join("/"),
    name: segments[segments.length - 1] ?? "",
  };
}
