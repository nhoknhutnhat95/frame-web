"use client";

import { useRef, useState } from "react";
import { TriangleAlert, Upload } from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { REQUEST_TYPE_LABEL } from "@/components/workflow/review-deadline";
import { assessCodec, readVideoCodec, type CodecVerdict } from "@/lib/media-probe";
import { RISKY_CODEC_WARNING } from "@/lib/constants";
import { FILE_INPUT_ACCEPT, formatForFile } from "@/lib/media-kind";
import { KIND_ICON } from "@/components/media/kind-icon";
import { cn } from "@/lib/utils";
import type { UploadOptions } from "@/lib/upload-client";
import type { ClientReviewTypeDto, VideoSummaryDto } from "@/types/workflow-dto";

/**
 * Starts an upload: either a brand new video, or a new version of an existing
 * one.
 *
 * A new version requires a change summary, because that is what the internal
 * reviewer reads first when deciding whether the feedback was addressed.
 */

interface NewVersionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  videos: VideoSummaryDto[];
  /**
   * Opened from a card, so which video this is a version of is already
   * answered. The two selects that ask it are then left out rather than shown
   * disabled: a question with one possible answer is not a question.
   */
  forVideo?: VideoSummaryDto | null;
  onEnqueue: (files: File[], options: UploadOptions) => void;
}

export function NewVersionDialog({
  open,
  onOpenChange,
  videos,
  forVideo,
  onEnqueue,
}: NewVersionDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [videoId, setVideoId] = useState<string>("");
  const [title, setTitle] = useState("");
  const [changeSummary, setChangeSummary] = useState("");
  const [reviewType, setReviewType] = useState<ClientReviewTypeDto>("standard");
  const [error, setError] = useState<string | null>(null);
  // The neutral upload glyph until something is chosen, and again for a file
  // the app does not recognise — which is also the file the server is about to
  // refuse, so the row is already saying something is wrong with it.
  const chosenFormat = file ? formatForFile(file) : null;
  const ChosenIcon = chosenFormat ? KIND_ICON[chosenFormat.kind] : Upload;

  // Read from the file's own header the moment it is picked, so a codec the
  // server would refuse is not learned after a multi-gigabyte upload.
  const [codecNotice, setCodecNotice] = useState<{
    verdict: CodecVerdict;
    message: string;
  } | null>(null);

  async function inspect(chosen: File) {
    setCodecNotice(null);
    // Only video has a codec this can read, and only video can be refused for
    // one. Sound and pictures fall through to the server, which is the
    // authority anyway — reading half a megabyte of a JPEG to learn nothing is
    // just a slower way of proceeding.
    if (formatForFile(chosen)?.kind !== "video") return;
    try {
      const codec = await readVideoCodec(chosen);
      const verdict = assessCodec(codec);

      // Unreadable containers come back unknown and are left to the server,
      // which is the authority either way.
      if (verdict === "refused") {
        setCodecNotice({
          verdict,
          message: `This file is ${codec!.toUpperCase()}, which is not supported. Re-encode it as MP4 (H.264 or AV1) or WebM (VP8, VP9 or AV1) and upload that.`,
        });
      } else if (verdict === "risky") {
        setCodecNotice({
          verdict,
          message: `This file is ${codec!.toUpperCase()}. ${RISKY_CODEC_WARNING}`,
        });
      }
    } catch {
      // Reading the file is a courtesy; failing at it changes nothing.
    }
  }

  // Only videos that can currently take a new version are offered, by the same
  // rule the server enforces.
  // Per line, not per card: a card whose script is approved is closed to
  // another script and open to its first video. Once a file is picked the list
  // narrows to the cards that could take *that* kind.
  const pickedKind = file ? (formatForFile(file)?.kind ?? null) : null;
  const revisable = videos.filter((video) =>
    pickedKind ? video.acceptsKinds.includes(pickedKind) : video.acceptsKinds.length > 0,
  );

  // A card names its own target; the general dialog asks for one.
  const effectiveMode = forVideo ? "existing" : mode;
  const effectiveVideoId = forVideo ? forVideo.id : videoId;

  function reset() {
    setFile(null);
    setTitle("");
    setChangeSummary("");
    setVideoId("");
    setMode("new");
    setError(null);
  }

  function submit() {
    if (!file) {
      setError("Choose a file");
      return;
    }
    if (effectiveMode === "existing" && !effectiveVideoId) {
      setError("Choose what this is a version of");
      return;
    }
    if (effectiveMode === "existing" && changeSummary.trim().length === 0) {
      setError("Describe what changed in this version");
      return;
    }

    onEnqueue([file], {
      videoId: effectiveMode === "existing" ? effectiveVideoId : undefined,
      videoTitle: effectiveMode === "new" ? title.trim() || file.name : undefined,
      changeSummary: changeSummary.trim(),
      clientReviewType: reviewType,
    });

    reset();
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{forVideo ? "Upload a new version" : "New asset"}</DialogTitle>
          <DialogDescription>
            {forVideo ? (
              <>
                This becomes v{forVideo.currentVersionNumber + 1} of{" "}
                <span className="font-medium text-foreground">{forVideo.title}</span>.
              </>
            ) : (
              "Video, audio or an image. Start a new asset, or add a version to something already in the project."
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="version-file">File</Label>
            <input
              ref={inputRef}
              id="version-file"
              type="file"
              accept={FILE_INPUT_ACCEPT}
              className="sr-only"
              onChange={(event) => {
                const chosen = event.target.files?.[0] ?? null;
                setFile(chosen);
                setCodecNotice(null);
                if (chosen && !title) setTitle(chosen.name.replace(/\.[^.]+$/, ""));
                if (chosen) void inspect(chosen);
              }}
            />
            <Button
              variant="outline"
              onClick={() => inputRef.current?.click()}
              title={file?.name}
              className="w-full min-w-0 justify-start"
            >
              {/* Named for what was actually picked, so the row confirms the
                  app read the file as the kind the person meant. */}
              <ChosenIcon aria-hidden />
              {/* Nothing caps a file name, and a long one pushed the whole
                  dialog wider than its own panel. */}
              <span className="min-w-0 truncate">{file ? file.name : "Choose a file…"}</span>
            </Button>

            {codecNotice ? (
              <p
                role="alert"
                className={cn(
                  "flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs",
                  // A refusal stops the upload; a caveat is for the person to
                  // weigh, so it must not look like the same thing.
                  codecNotice.verdict === "refused"
                    ? "border-destructive/40 bg-destructive/5 text-destructive"
                    : "border-warning/40 bg-warning/5 text-warning",
                )}
              >
                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                <span>{codecNotice.message}</span>
              </p>
            ) : null}
          </div>

          <div className={cn("flex flex-col gap-2", forVideo && "hidden")}>
            <Label htmlFor="version-mode">This upload is</Label>
            <Select value={mode} onValueChange={(value) => setMode(value as "new" | "existing")}>
              <SelectTrigger id="version-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="new">A new asset</SelectItem>
                <SelectItem value="existing" disabled={revisable.length === 0}>
                  A new version of something already here
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          {effectiveMode === "new" ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="version-title">Title</Label>
              <Input
                id="version-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={200}
                placeholder="TVC Summer Campaign 30s"
              />
            </div>
          ) : (
            <div className={cn("flex flex-col gap-2", forVideo && "hidden")}>
              <Label htmlFor="version-video">Asset</Label>
              <Select value={videoId} onValueChange={setVideoId}>
                {/* Titles run to 200 characters; without a cap the trigger
                    grows to fit one and takes the dialog with it. */}
                <SelectTrigger id="version-video" className="w-full min-w-0">
                  <SelectValue placeholder="Choose an asset" className="truncate" />
                </SelectTrigger>
                <SelectContent>
                  {revisable.map((video) => (
                    <SelectItem key={video.id} value={video.id}>
                      {video.title} (v{video.currentVersionNumber})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor="version-summary">
              {effectiveMode === "existing" ? "What changed" : "Notes (optional)"}
            </Label>
            <Textarea
              id="version-summary"
              value={changeSummary}
              onChange={(event) => setChangeSummary(event.target.value)}
              rows={3}
              maxLength={1000}
              placeholder={
                effectiveMode === "existing"
                  ? "Trimmed the intro, moved the logo to 00:03"
                  : "Anything the reviewers should know"
              }
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="version-review-type">Client review deadline</Label>
            <Select
              value={reviewType}
              onValueChange={(value) => setReviewType(value as ClientReviewTypeDto)}
            >
              <SelectTrigger id="version-review-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="standard">{REQUEST_TYPE_LABEL.standard}</SelectItem>
                <SelectItem value="urgent">{REQUEST_TYPE_LABEL.urgent}</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Applied when internal review approves and the version reaches the client.
            </p>
          </div>

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {/* A codec the server will refuse is not worth uploading. */}
          <Button onClick={submit} disabled={codecNotice?.verdict === "refused"}>
            <Upload aria-hidden />
            Upload
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
