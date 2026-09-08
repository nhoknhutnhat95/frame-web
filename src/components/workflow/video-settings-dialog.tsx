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
      toast.error("Nội dung cần có tiêu đề");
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
      toast.success("Đã cập nhật nội dung");
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không lưu được các thay đổi đó"));
    } finally {
      setIsSaving(false);
    }
  }

  /**
   * Closing without saving, and dropping the edit with it.
   *
   * This dialog stays mounted between opens — the card renders it beside the
   * menu that opens it — so its fields are seeded once and then keep whatever
   * was typed into them. Nothing cleared them on the way out, so a title
   * changed and then abandoned was still there the next time the dialog
   * opened, with "Lưu" beside it. Saving is the other way out and deliberately
   * does not reset: what is on screen then is what was just written.
   */
  function cancel() {
    onOpenChange(false);
    setTitle(video.title);
    setDescription(video.description);
    setTagIds(video.tagIds);
    setInternalReviewerIds(video.internalReviewerIds);
    setClientReviewerIds(video.clientReviewerIds);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : cancel())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Thông tin nội dung</DialogTitle>
          <DialogDescription>
            Thay đổi áp dụng cho cả nội dung, không riêng một phiên bản.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="video-title">Tiêu đề</Label>
            <Input
              id="video-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="video-description">Mô tả</Label>
            <Textarea
              id="video-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="Nội dung này dùng để làm gì"
            />
          </div>

          <TagPicker tags={tags} selected={tagIds} onChange={setTagIds} projectId={projectId} />

          {canAssignReviewers ? (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor="video-internal-reviewers">Người duyệt nội bộ</Label>
                <ReviewerPicker
                  id="video-internal-reviewers"
                  projectId={projectId}
                  role="internal_reviewer"
                  value={internalReviewerIds}
                  onChange={setInternalReviewerIds}
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="video-client-reviewers">Khách duyệt</Label>
                <ReviewerPicker
                  id="video-client-reviewers"
                  projectId={projectId}
                  role="client_reviewer"
                  value={clientReviewerIds}
                  onChange={setClientReviewerIds}
                />
                <p className="text-xs text-muted-foreground">
                  Chỉ khách duyệt được chỉ định mới dừng được đồng hồ tự duyệt.
                </p>
              </div>
            </>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={cancel} disabled={isSaving}>
            Huỷ
          </Button>
          <Button onClick={save} disabled={isSaving}>
            {isSaving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Lưu thay đổi
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
