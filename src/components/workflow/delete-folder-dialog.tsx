"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { apiFetch, messageFor } from "@/lib/api-client";
import { pluralize } from "@/lib/format";
import type { FolderSummaryDto } from "@/types/workflow-dto";

/**
 * Confirms deleting a folder.
 *
 * The wording is the whole point of this dialog: deleting a folder here does
 * not delete videos, and the person about to click needs to know that before
 * they hesitate over it — or before they assume the opposite and lose work
 * they thought they had removed.
 */
export function DeleteFolderDialog({
  folder,
  projectId,
  onOpenChange,
}: {
  folder: FolderSummaryDto | null;
  projectId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [isBusy, setIsBusy] = useState(false);

  async function remove() {
    if (!folder) return;
    setIsBusy(true);
    try {
      await apiFetch(`/api/projects/${projectId}/folders/${folder.id}`, { method: "DELETE" });
      toast.success(`Deleted "${folder.name}"`);
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not delete that folder"));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <AlertDialog open={folder != null} onOpenChange={(open) => !open && onOpenChange(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete &ldquo;{folder?.name}&rdquo;?</AlertDialogTitle>
          <AlertDialogDescription>
            {folder && folder.itemCount > 0
              ? `The ${folder.itemCount} ${pluralize(folder.itemCount, "item")} inside move up one level rather than being deleted. Only the folder itself goes.`
              : "The folder is empty, so nothing else changes."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isBusy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={isBusy}
            onClick={(event) => {
              // Keep the dialog up until the request settles.
              event.preventDefault();
              void remove();
            }}
          >
            {isBusy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Delete folder
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
