"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Check, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ReviewerPicker } from "@/components/workflow/reviewer-picker";
import { DeleteProjectDialog } from "@/components/projects/project-dialogs";
import { apiFetch, messageFor } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { TagSummaryDto } from "@/types/workflow-dto";

/**
 * Project settings: tags, default reviewers, and the project itself.
 *
 * Defaults matter because the upload form does not ask for reviewers: a video
 * created by dropping a file onto the project takes them from here, so leaving
 * them empty means nobody gets told there is something to review.
 *
 * Archiving and deleting live here as well as on the projects list. They were
 * only on the list, which meant the way to put a project away was to leave it
 * first — and the settings of a thing are where people look for what to do
 * with the thing.
 */

const TAG_COLORS = ["violet", "blue", "emerald", "amber", "rose", "cyan", "slate"] as const;

const SWATCH: Record<string, string> = {
  violet: "bg-chart-1",
  blue: "bg-chart-2",
  emerald: "bg-success",
  amber: "bg-warning",
  rose: "bg-chart-5",
  cyan: "bg-chart-2",
  slate: "bg-muted-foreground",
};

interface ProjectSettingsTabProps {
  projectId: string;
  projectName: string;
  /** Whether the project is already put away, which flips one button's sense. */
  isArchived: boolean;
  /** What the delete confirmation has to name out loud. */
  assetCount: number;
  tags: TagSummaryDto[];
  defaultInternalReviewerIds: string[];
  defaultClientReviewerIds: string[];
  canArchiveProject: boolean;
  canDeleteProject: boolean;
}

export function ProjectSettingsTab({
  projectId,
  projectName,
  isArchived,
  assetCount,
  tags,
  defaultInternalReviewerIds,
  defaultClientReviewerIds,
  canArchiveProject,
  canDeleteProject,
}: ProjectSettingsTabProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [color, setColor] = useState<(typeof TAG_COLORS)[number]>("violet");
  const [isSubmitting, setIsSubmitting] = useState(false);

  /** The tag being renamed, and the values it is being renamed to. */
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState<(typeof TAG_COLORS)[number]>("violet");
  const [isSavingTag, setIsSavingTag] = useState(false);

  const [isArchivingProject, setIsArchivingProject] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeletingProject, setIsDeletingProject] = useState(false);

  const [internalDefaults, setInternalDefaults] = useState(defaultInternalReviewerIds);
  const [clientDefaults, setClientDefaults] = useState(defaultClientReviewerIds);
  const [isSavingDefaults, setIsSavingDefaults] = useState(false);

  const defaultsChanged =
    internalDefaults.join(",") !== defaultInternalReviewerIds.join(",") ||
    clientDefaults.join(",") !== defaultClientReviewerIds.join(",");

  async function saveDefaults() {
    setIsSavingDefaults(true);
    try {
      await apiFetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        body: {
          defaultInternalReviewerIds: internalDefaults,
          defaultClientReviewerIds: clientDefaults,
        },
      });
      toast.success("Đã lưu người duyệt mặc định");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không lưu được các mặc định đó"));
    } finally {
      setIsSavingDefaults(false);
    }
  }

  async function createTag() {
    const trimmed = name.trim();
    if (!trimmed) return;

    setIsSubmitting(true);
    try {
      await apiFetch(`/api/projects/${projectId}/tags`, {
        method: "POST",
        body: { name: trimmed, color },
      });
      setName("");
      toast.success("Đã tạo thẻ");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không tạo được thẻ đó"));
    } finally {
      setIsSubmitting(false);
    }
  }

  function startEditing(tag: TagSummaryDto) {
    setEditingTagId(tag.id);
    setEditName(tag.name);
    setEditColor(tag.color as (typeof TAG_COLORS)[number]);
  }

  /**
   * Renames a tag, or recolours it.
   *
   * The route for this has existed since tags did; nothing ever called it, so a
   * tag named wrongly could only be archived and made again — losing it from
   * every video it was on in the process.
   */
  async function saveTag(tag: TagSummaryDto) {
    const trimmed = editName.trim();
    if (!trimmed) return;

    setIsSavingTag(true);
    try {
      await apiFetch(`/api/tags/${tag.id}`, {
        method: "PATCH",
        body: { name: trimmed, color: editColor },
      });
      setEditingTagId(null);
      toast.success("Đã cập nhật thẻ");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không cập nhật được thẻ đó"));
    } finally {
      setIsSavingTag(false);
    }
  }

  async function setProjectStatus(next: "active" | "archived") {
    setIsArchivingProject(true);
    try {
      await apiFetch(`/api/projects/${projectId}`, { method: "PATCH", body: { status: next } });
      toast.success(next === "archived" ? "Đã lưu trữ dự án" : "Đã khôi phục dự án");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không đổi được trạng thái dự án"));
    } finally {
      setIsArchivingProject(false);
    }
  }

  async function deleteProject() {
    if (isDeletingProject) return;
    setIsDeletingProject(true);
    try {
      await apiFetch<void>(`/api/projects/${projectId}`, {
        method: "DELETE",
        body: { confirm: true },
      });
      toast.success("Đã xoá dự án");
      // Nothing here to come back to, so it leaves rather than refreshing onto
      // a page that no longer has anything behind it.
      router.replace("/projects");
    } catch (error) {
      toast.error(messageFor(error, "Không xoá được dự án"));
      setIsDeletingProject(false);
    }
  }

  async function archiveTag(tag: TagSummaryDto) {
    try {
      await apiFetch(`/api/tags/${tag.id}`, { method: "DELETE" });
      toast.success(`Đã lưu trữ "${tag.name}"`);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không lưu trữ được thẻ đó"));
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <section className="mb-10 max-w-2xl">
        <h3 className="mb-1 text-sm font-medium">Người duyệt mặc định</h3>
        <p className="mb-4 text-xs text-muted-foreground">
          Nội dung mới sẽ bắt đầu với những người duyệt này. Chỉ chọn được người đã giữ đúng vai trò
          trong dự án, và đổi mặc định không ảnh hưởng tới nội dung đã có.
        </p>

        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="default-internal-reviewers">Người duyệt nội bộ</Label>
            <ReviewerPicker
              id="default-internal-reviewers"
              projectId={projectId}
              role="internal_reviewer"
              value={internalDefaults}
              onChange={setInternalDefaults}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="default-client-reviewers">Khách duyệt</Label>
            <ReviewerPicker
              id="default-client-reviewers"
              projectId={projectId}
              role="client_reviewer"
              value={clientDefaults}
              onChange={setClientDefaults}
            />
          </div>
        </div>

        <Button onClick={saveDefaults} disabled={!defaultsChanged || isSavingDefaults}>
          {isSavingDefaults ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          Lưu mặc định
        </Button>
      </section>

      <section className="max-w-2xl">
        <h3 className="mb-1 text-sm font-medium">Thẻ</h3>
        <p className="mb-4 text-xs text-muted-foreground">
          Thẻ dùng để nhóm nội dung trong dự án. Lưu trữ một thẻ sẽ gỡ nó khỏi mọi nội dung nhưng
          vẫn giữ nguyên lịch sử.
        </p>

        <div className="mb-4 flex flex-wrap items-end gap-2">
          <div className="flex min-w-48 flex-1 flex-col gap-2">
            <Label htmlFor="tag-name">Thẻ mới</Label>
            <Input
              id="tag-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void createTag();
              }}
              maxLength={40}
              placeholder="Bản chính"
              className="h-9"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="tag-color">Màu</Label>
            <Select
              value={color}
              onValueChange={(value) => setColor(value as (typeof TAG_COLORS)[number])}
            >
              <SelectTrigger id="tag-color" className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TAG_COLORS.map((option) => (
                  <SelectItem key={option} value={option}>
                    <span className={cn("size-3 rounded-full", SWATCH[option])} aria-hidden />
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Button onClick={createTag} disabled={isSubmitting || name.trim().length === 0}>
            {isSubmitting ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Plus aria-hidden />
            )}
            Thêm
          </Button>
        </div>

        {tags.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có thẻ nào.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {tags.map((tag) =>
              editingTagId === tag.id ? (
                <li key={tag.id} className="flex items-center gap-2 px-4 py-2">
                  <Input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void saveTag(tag);
                      if (event.key === "Escape") setEditingTagId(null);
                    }}
                    maxLength={40}
                    aria-label={`Tên của thẻ ${tag.name}`}
                    autoFocus
                    className="h-8 flex-1"
                  />

                  <Select
                    value={editColor}
                    onValueChange={(value) => setEditColor(value as (typeof TAG_COLORS)[number])}
                  >
                    <SelectTrigger aria-label={`Màu của thẻ ${tag.name}`} className="h-8 w-28">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TAG_COLORS.map((option) => (
                        <SelectItem key={option} value={option}>
                          <span className={cn("size-3 rounded-full", SWATCH[option])} aria-hidden />
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={isSavingTag || editName.trim().length === 0}
                    onClick={() => void saveTag(tag)}
                    aria-label={`Lưu thẻ ${tag.name}`}
                  >
                    {isSavingTag ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <Check className="size-4" aria-hidden />
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setEditingTagId(null)}
                    aria-label="Ngừng sửa thẻ này"
                  >
                    <X className="size-4" aria-hidden />
                  </Button>
                </li>
              ) : (
                <li key={tag.id} className="flex items-center gap-3 px-4 py-2.5">
                  <span
                    className={cn("size-3 shrink-0 rounded-full", SWATCH[tag.color])}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">{tag.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {tag.videoCount} nội dung
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => startEditing(tag)}
                    aria-label={`Đổi tên thẻ ${tag.name}`}
                  >
                    <Pencil className="size-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => archiveTag(tag)}
                    aria-label={`Lưu trữ thẻ ${tag.name}`}
                  >
                    <Trash2 className="size-4 text-destructive" aria-hidden />
                  </Button>
                </li>
              ),
            )}
          </ul>
        )}
      </section>

      {canArchiveProject || canDeleteProject ? (
        <section className="mt-10 max-w-2xl">
          <h3 className="mb-1 text-sm font-medium">Dự án này</h3>
          <p className="mb-4 text-xs text-muted-foreground">
            Lưu trữ chỉ đưa dự án ra khỏi danh sách đang chạy và giữ nguyên mọi thứ. Xoá thì không.
          </p>

          <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
            {canArchiveProject ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{isArchived ? "Đã lưu trữ" : "Đang chạy"}</p>
                  <p className="text-xs text-muted-foreground">
                    {isArchived
                      ? "Không ai thấy nó trong danh sách dự án cho tới khi được khôi phục."
                      : "Cất đi mà không mất gì; có thể khôi phục lại."}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isArchivingProject}
                  onClick={() => void setProjectStatus(isArchived ? "active" : "archived")}
                >
                  {isArchivingProject ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : isArchived ? (
                    <ArchiveRestore aria-hidden />
                  ) : (
                    <Archive aria-hidden />
                  )}
                  {isArchived ? "Khôi phục dự án" : "Lưu trữ dự án"}
                </Button>
              </div>
            ) : null}

            {canDeleteProject ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">Xoá dự án này</p>
                  <p className="text-xs text-muted-foreground">
                    Mọi nội dung, bình luận và link chia sẻ đều mất, và các tệp bị xoá khỏi ổ đĩa.
                  </p>
                </div>
                <Button variant="destructive" size="sm" onClick={() => setIsConfirmingDelete(true)}>
                  <Trash2 aria-hidden />
                  Xoá dự án
                </Button>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* The same warning the projects list shows, from the same component:
          one of the two drifting from the other is how a confirmation ends up
          understating what it is about to do. */}
      <DeleteProjectDialog
        project={isConfirmingDelete ? { name: projectName, assetCount } : null}
        onOpenChange={(open) => !open && setIsConfirmingDelete(false)}
        isDeleting={isDeletingProject}
        onConfirm={() => void deleteProject()}
      />
    </div>
  );
}
