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
import { LINK_URL_MAX, linkHost, normalizeLinkInput } from "@/lib/script-links";

/**
 * Adding a script link to the board, or changing one (D154).
 *
 * A card that is only an address — a script kept in Google Docs, say — which
 * opens in a new tab. Mounted only while it is open, so the fields start on
 * the card's own values without an effect writing state after the fact.
 */
export function LinkDialog({
  onOpenChange,
  projectId,
  folderId,
  editing,
}: {
  onOpenChange: (open: boolean) => void;
  projectId: string;
  /** Where a new link goes: the folder being looked at, or null for the top. */
  folderId: string | null;
  editing: { id: string; title: string; url: string } | null;
}) {
  const router = useRouter();
  const [url, setUrl] = useState(editing?.url ?? "");
  const [title, setTitle] = useState(editing?.title ?? "");
  const [isBusy, setIsBusy] = useState(false);

  const address = normalizeLinkInput(url);
  // Named after where it points until somebody names it.
  const name = title.trim() || (address ? linkHost(address) : "");

  async function submit() {
    if (!address || isBusy) return;
    setIsBusy(true);
    try {
      if (editing) {
        await apiFetch(`/api/videos/${editing.id}`, {
          method: "PATCH",
          body: { title: name, linkUrl: address },
        });
        toast.success("Đã lưu link");
      } else {
        await apiFetch(`/api/projects/${projectId}/videos`, {
          method: "POST",
          body: { title: name, linkUrl: address, folderId: folderId ?? "root" },
        });
        toast.success(`Đã thêm "${name}"`);
      }
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, editing ? "Không lưu được link" : "Không thêm được link"));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "Sửa link kịch bản" : "Link kịch bản"}</DialogTitle>
          <DialogDescription>
            Kịch bản để ở nơi khác, như Google Docs. Bấm vào thẻ là mở link ở tab mới.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          // The browser's own check refuses "docs.google.com/…" for having no
          // scheme, before the scheme can be put on it. The server checks.
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="link-url">Đường link</Label>
            <Input
              id="link-url"
              type="url"
              inputMode="url"
              value={url}
              maxLength={LINK_URL_MAX}
              autoFocus
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://docs.google.com/document/d/…"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="link-title">Tên</Label>
            <Input
              id="link-title"
              value={title}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
              // What it will be called if left empty, so leaving it is a choice.
              placeholder={address ? linkHost(address) : "Kịch bản tập 1"}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={isBusy}
            >
              Huỷ
            </Button>
            <Button type="submit" disabled={isBusy || !address}>
              {isBusy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {editing ? "Lưu" : "Thêm"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
