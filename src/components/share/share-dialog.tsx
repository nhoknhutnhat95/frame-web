"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Globe, Link2, Loader2, MessageSquare, Share2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import { apiFetch, messageFor } from "@/lib/api-client";
import { formatAbsoluteDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CreatedShareLinkDto, ShareLinkDto } from "@/types/dto";
import type { SharePermission } from "@/schemas/share-link";

type ExpiryChoice = "never" | "1" | "7" | "30";

const EXPIRY_LABEL: Record<ExpiryChoice, string> = {
  never: "Never",
  "1": "1 day",
  "7": "7 days",
  "30": "30 days",
};

function expiryToIso(choice: ExpiryChoice): string | null {
  if (choice === "never") return null;
  const days = Number(choice);
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

interface ShareDialogProps {
  assetId: string;
}

export function ShareDialog({ assetId }: ShareDialogProps) {
  const [open, setOpen] = useState(false);
  const [permission, setPermission] = useState<SharePermission>("view");
  const [expiry, setExpiry] = useState<ExpiryChoice>("never");
  const [links, setLinks] = useState<ShareLinkDto[]>([]);
  const [created, setCreated] = useState<CreatedShareLinkDto | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadLinks = useCallback(async () => {
    try {
      const data = await apiFetch<{ items: ShareLinkDto[] }>(`/api/share-links?assetId=${assetId}`);
      setLinks(data.items);
    } catch {
      // Keep whatever was listed before; creating a link still works.
    }
  }, [assetId]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      const data = await apiFetch<{ items: ShareLinkDto[] }>(
        `/api/share-links?assetId=${assetId}`,
      ).catch(() => null);
      if (!cancelled && data) setLinks(data.items);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, assetId]);

  async function create() {
    setIsCreating(true);
    try {
      const link = await apiFetch<CreatedShareLinkDto>("/api/share-links", {
        method: "POST",
        body: { assetId, permission, expiresAt: expiryToIso(expiry) },
      });
      setCreated(link);
      await copy(link.url);
      void loadLinks();
    } catch (error) {
      toast.error(messageFor(error, "Could not create the share link"));
    } finally {
      setIsCreating(false);
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Link copied to your clipboard");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.message("Copy the link from the box above");
    }
  }

  async function revoke(id: string) {
    try {
      await apiFetch<void>(`/api/share-links/${id}`, { method: "DELETE" });
      toast.success("Link revoked");
      if (created && created.id === id) setCreated(null);
      void loadLinks();
    } catch (error) {
      toast.error(messageFor(error, "Could not revoke the link"));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // The raw token is shown once; do not keep it around after closing.
        if (!next) setCreated(null);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Share2 aria-hidden />
          Share
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share this video</DialogTitle>
          <DialogDescription>
            Anyone with the link can open this video without signing in. Only comments marked public
            are visible.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="share-permission">Permission</Label>
              <Select
                value={permission}
                onValueChange={(value) => setPermission(value as SharePermission)}
              >
                <SelectTrigger id="share-permission">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="view">
                    <Globe aria-hidden />
                    View only
                  </SelectItem>
                  <SelectItem value="comment">
                    <MessageSquare aria-hidden />
                    Can comment
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="share-expiry">Expires</Label>
              <Select value={expiry} onValueChange={(value) => setExpiry(value as ExpiryChoice)}>
                <SelectTrigger id="share-expiry">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(EXPIRY_LABEL) as ExpiryChoice[]).map((choice) => (
                    <SelectItem key={choice} value={choice}>
                      {EXPIRY_LABEL[choice]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <Button onClick={create} disabled={isCreating}>
            {isCreating ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Link2 aria-hidden />
            )}
            Create link
          </Button>

          {created ? (
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-panel p-3">
              <p className="text-xs font-medium">Copy this link now — it is shown only once.</p>
              <div className="flex gap-2">
                <Input readOnly value={created.url} className="font-mono text-xs" />
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => copy(created.url)}
                  aria-label="Copy share link"
                >
                  {copied ? (
                    <Check className={cn("size-4", "text-success")} aria-hidden />
                  ) : (
                    <Copy className="size-4" aria-hidden />
                  )}
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Active links</h3>
            {links.length === 0 ? (
              <p className="text-xs text-muted-foreground">No active share links.</p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {links.map((link) => (
                  <li key={link.id} className="flex items-center gap-3 px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-medium">
                        {link.permission === "comment" ? "Can comment" : "View only"}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        Created {formatAbsoluteDate(link.createdAt)}
                        {link.expiresAt ? ` · Expires ${formatAbsoluteDate(link.expiresAt)}` : ""}
                      </span>
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => revoke(link.id)}
                      aria-label="Revoke this share link"
                    >
                      <Trash2 className="size-4 text-destructive" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
