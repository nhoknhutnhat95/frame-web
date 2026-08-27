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
import { Textarea } from "@/components/ui/textarea";
import { ReviewerPicker } from "@/components/workflow/reviewer-picker";
import { apiFetch, messageFor } from "@/lib/api-client";
import { TagPicker } from "@/components/workflow/tag-picker";
import type { TagSummaryDto, VideoSummaryDto } from "@/types/workflow-dto";

/**
 * Editing a video's title, description, tags and reviewers.
 *
 * Tags and reviewers are sent only when they changed. `PATCH /api/videos/[id]`
 * validates that every tag belongs to the project and every reviewer is an
 * active member with the matching role, so an invalid combination is refused
 * server-side rather than merely hidden here.
 */

interface VideoSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  video: VideoSummaryDto;
  tags: TagSummaryDto[];
  /** Reviewer assignment is an admin action; tags and titles are not. */
  canAssignReviewers: boolean;
}

function sameSet(a: string[], b: string[]) {
  return a.length === b.length && a.every((entry) => b.includes(entry));
}

export function VideoSettingsDialog({
  open,
  onOpenChange,
  projectId,
  video,
  tags,
  canAssignReviewers,
}: VideoSettingsDialogProps) {
  const router = useRouter();
  const [title, setTitle] = useState(video.title);
  const [description, setDescription] = useState(video.description);
  const [tagIds, setTagIds] = useState<string[]>(video.tagIds);
  const [internalReviewerIds, setInternalReviewerIds] = useState(video.internalReviewerIds);
  const [clientReviewerIds, setClientReviewerIds] = useState(video.clientReviewerIds);
  const [isSaving, setIsSaving] = useState(false);

  async function save() {
    const trimmed = title.trim();
    if (!trimmed) {
      toast.error("An asset needs a title");
      return;
    }

    const changes: Record<string, unknown> = {};
    if (trimmed !== video.title) changes.title = trimmed;
    if (description.trim() !== video.description) changes.description = description.trim();
    if (!sameSet(tagIds, video.tagIds)) changes.tagIds = tagIds;
    if (canAssignReviewers) {
      if (!sameSet(internalReviewerIds, video.internalReviewerIds)) {
        changes.internalReviewerIds = internalReviewerIds;
      }
      if (!sameSet(clientReviewerIds, video.clientReviewerIds)) {
        changes.clientReviewerIds = clientReviewerIds;
      }
    }

    if (Object.keys(changes).length === 0) {
      onOpenChange(false);
      return;
    }

    setIsSaving(true);
    try {
      await apiFetch(`/api/videos/${video.id}`, { method: "PATCH", body: changes });
      toast.success("Asset updated");
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not save those changes"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Video details</DialogTitle>
          <DialogDescription>
            Changes apply to the whole video, not to a single version.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="video-title">Title</Label>
            <Input
              id="video-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="video-description">Description</Label>
            <Textarea
              id="video-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="What this piece of content is for"
            />
          </div>

          <TagPicker
            tags={tags}
            selected={tagIds}
            onChange={setTagIds}
            projectId={projectId}
          />

          {canAssignReviewers ? (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor="video-internal-reviewers">Internal reviewers</Label>
                <ReviewerPicker
                  id="video-internal-reviewers"
                  projectId={projectId}
                  role="internal_reviewer"
                  value={internalReviewerIds}
                  onChange={setInternalReviewerIds}
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="video-client-reviewers">Client reviewers</Label>
                <ReviewerPicker
                  id="video-client-reviewers"
                  projectId={projectId}
                  role="client_reviewer"
                  value={clientReviewerIds}
                  onChange={setClientReviewerIds}
                />
                <p className="text-xs text-muted-foreground">
                  Only an assigned client reviewer stops the automatic approval clock.
                </p>
              </div>
            </>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={isSaving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={isSaving}>
            {isSaving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
