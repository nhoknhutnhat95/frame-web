"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AssetDto } from "@/types/dto";

interface RenameBodyProps {
  asset: AssetDto;
  isSaving: boolean;
  onSubmit: (displayName: string) => void;
  onCancel: () => void;
}

function RenameBody({ asset, isSaving, onSubmit, onCancel }: RenameBodyProps) {
  const [name, setName] = useState(asset.displayName);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a name");
      return;
    }
    setError(null);
    onSubmit(trimmed);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle>Rename video</DialogTitle>
        <DialogDescription>
          This changes the display name only. The original file name is kept in the Fields panel.
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-2">
        <Label htmlFor="asset-name">Name</Label>
        <Input
          id="asset-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={200}
          autoFocus
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "asset-name-error" : undefined}
        />
        {error ? (
          <p id="asset-name-error" className="text-destructive text-xs">
            {error}
          </p>
        ) : null}
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSaving}>
          {isSaving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

interface RenameAssetDialogProps {
  asset: AssetDto | null;
  onOpenChange: (open: boolean) => void;
  isSaving: boolean;
  onSubmit: (displayName: string) => void;
}

export function RenameAssetDialog({
  asset,
  onOpenChange,
  isSaving,
  onSubmit,
}: RenameAssetDialogProps) {
  return (
    <Dialog open={asset != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {asset ? (
          <RenameBody
            asset={asset}
            isSaving={isSaving}
            onSubmit={onSubmit}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface DeleteAssetDialogProps {
  asset: AssetDto | null;
  onOpenChange: (open: boolean) => void;
  isDeleting: boolean;
  onConfirm: () => void;
}

export function DeleteAssetDialog({
  asset,
  onOpenChange,
  isDeleting,
  onConfirm,
}: DeleteAssetDialogProps) {
  return (
    <AlertDialog open={asset != null} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{asset?.displayName}”?</AlertDialogTitle>
          <AlertDialogDescription>
            This permanently deletes the video file, every comment on it and any share links. This
            cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={isDeleting}
            onClick={(event) => {
              event.preventDefault();
              onConfirm();
            }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {isDeleting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Delete video
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
