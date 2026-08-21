"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiFetch, messageFor } from "@/lib/api-client";
import type { FolderSummaryDto } from "@/types/workflow-dto";

/**
 * Creating a folder and renaming one differ only in where the name is sent.
 *
 * Mounted only while it is open, so the field starts on the right name without
 * an effect writing state after the fact.
 */
export function FolderDialog({
  onOpenChange,
  projectId,
  parentFolderId,
  editing,
}: {
  onOpenChange: (open: boolean) => void;
  projectId: string;
  /** Where a new folder is created. Ignored when renaming. */
  parentFolderId: string | null;
  editing: FolderSummaryDto | null;
}) {
  const router = useRouter();
  const [name, setName] = useState(editing?.name ?? "");
  const [isBusy, setIsBusy] = useState(false);

  async function submit() {
    const trimmed = name.trim();
    if (!trimmed) return;
    setIsBusy(true);
    try {
      if (editing) {
        await apiFetch(`/api/projects/${projectId}/folders/${editing.id}`, {
          method: "PATCH",
          body: { name: trimmed },
        });
        toast.success(`Renamed to "${trimmed}"`);
      } else {
        await apiFetch(`/api/projects/${projectId}/folders`, {
          method: "POST",
          body: { name: trimmed, parentFolderId: parentFolderId ?? "root" },
        });
        toast.success(`Created "${trimmed}"`);
      }
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, editing ? "Could not rename that" : "Could not create that"));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "Rename folder" : "New folder"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Everything inside stays where it is."
              : "Folders group work inside a project. They do not change who can see anything."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="folder-name">Name</Label>
          <Input
            id="folder-name"
            value={name}
            maxLength={80}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && name.trim() && !isBusy) void submit();
            }}
            placeholder="Pre-Production"
          />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={isBusy}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={isBusy || !name.trim()}>
            {isBusy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {editing ? "Rename" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
