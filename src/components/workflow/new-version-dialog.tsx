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
import { describeCodec, type CodecNotice } from "@/lib/media-probe";
import {
  FILE_INPUT_ACCEPT,
  formatForFile,
  MEDIA_KINDS,
  type MediaKind,
} from "@/lib/media-kind";
import {
  kindsThatWouldStartALine,
  nextNumberOnLine,
  startsALine,
} from "@/lib/version-lines";
import { KIND_ICON, KIND_LABEL } from "@/components/media/kind-icon";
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
  /**
   * A file already chosen elsewhere — through the board's own picker, say. The
   * picker used to hand its file straight to the upload queue, which refused
   * anything but a script and left the person nowhere; the file arrives here
   * instead, with the only remaining question on screen.
   */
  initialFile?: File | null;
  /**
   * A script chosen already, because the dialog was opened from its card. The
   * picker still shows — this is the same form as any other upload, with one
   * answer filled in rather than a different form with the answer hidden.
   */
  initialVideoId?: string;
  /** What was already read off that file, so it is not read twice. */
  initialCodecNotice?: CodecNotice | null;
  onEnqueue: (files: File[], options: UploadOptions) => void;
}

/** What a card already holds, one line of versions per kind. */
function summarise(versions: VideoSummaryDto["versions"]): string {
  const newest = new Map<MediaKind, number>();
  for (const version of versions) {
    newest.set(version.kind, Math.max(newest.get(version.kind) ?? 0, version.versionNumber));
  }
  return (
    MEDIA_KINDS.filter((kind) => newest.has(kind))
      .map((kind) => `${KIND_LABEL[kind]} v${newest.get(kind)}`)
      .join(" · ") || "Nothing yet"
  );
}

/** A file name without its extension, which is what a card is called by default. */
function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

export function NewVersionDialog({
  open,
  onOpenChange,
  videos,
  forVideo,
  initialFile,
  initialVideoId,
  initialCodecNotice,
  onEnqueue,
}: NewVersionDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(initialFile ?? null);
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [videoId, setVideoId] = useState<string>(initialVideoId ?? "");
  const [title, setTitle] = useState(initialFile ? stripExtension(initialFile.name) : "");
  const [changeSummary, setChangeSummary] = useState("");
  const [reviewType, setReviewType] = useState<ClientReviewTypeDto>("standard");
  const [error, setError] = useState<string | null>(null);
  // The neutral upload glyph until something is chosen, and again for a file
  // the app does not recognise — which is also the file the server is about to
  // refuse, so the row is already saying something is wrong with it.
  const chosenFormat = file ? formatForFile(file) : null;
  const ChosenIcon = chosenFormat ? KIND_ICON[chosenFormat.kind] : Upload;

  const [codecNotice, setCodecNotice] = useState<CodecNotice | null>(initialCodecNotice ?? null);

  async function inspect(chosen: File) {
    setCodecNotice(await describeCodec(chosen));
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
  //
  // For anything but a script the file has already answered it. Nothing is made
  // before the words are signed off, so a video, a sound or a picture always
  // joins a script that exists — it can never start a card of its own. Only a
  // script is genuinely ambiguous: it either opens a new card or revises the
  // one already there, and that is the only case still worth asking about.
  const mustAttach = pickedKind != null && pickedKind !== "script";
  const effectiveMode = forVideo || mustAttach ? "existing" : mode;
  const effectiveVideoId = forVideo ? forVideo.id : videoId;

  // Nothing on the board can take this file. Said here, with the reason, rather
  // than left to the server to refuse after the bytes have moved.
  const nowhereToPutIt = mustAttach && !forVideo && revisable.length === 0;

  // Where this file would land on the card the dialog was opened from. Only
  // knowable once the kind is: each kind is its own line of versions, so a card
  // showing v2 of a cut still takes a first piece of audio as v1.
  const nextOnItsLine =
    forVideo && pickedKind ? nextNumberOnLine(forVideo.versions, pickedKind) : null;


  // Whether this upload starts a line or revises one — the same question the
  // card menu answers, from the same function, so the row that opens this
  // dialog cannot say one thing while the dialog says another.
  //
  // Before a file is picked the card answers it; after, the file does. A first
  // cut is not a revision of anything, so it is not asked what changed: there
  // is no previous version of it for anything to have changed from.
  const target = forVideo ?? videos.find((video) => video.id === videoId) ?? null;
  const startingALine = target
    ? pickedKind
      ? startsALine(target.versions, pickedKind)
      : kindsThatWouldStartALine(target.acceptsKinds, target.versions) != null
    : false;
  const isRevision = effectiveMode === "existing" && !startingALine;

  function reset() {
    setFile(null);
    setTitle("");
    setChangeSummary("");
    setVideoId(initialVideoId ?? "");
    setMode("new");
    setError(null);
    // Both of these outlived the file they were about: a codec warning from
    // the last pick sat over a dialog with nothing in it, and an urgent
    // deadline chosen once became the default for everything after.
    setCodecNotice(null);
    setReviewType("standard");
    // The element keeps its own value, and React state cannot clear it.
    // Left set, choosing the *same* file again fires no change event, so the
    // dialog stayed empty and the Upload button refused a file the person had
    // just picked.
    if (inputRef.current) inputRef.current.value = "";
  }

  /** Every way out of the dialog, so none of them can skip the clearing. */
  function close() {
    reset();
    onOpenChange(false);
  }

  function submit() {
    if (!file) {
      setError("Choose a file");
      return;
    }
    if (effectiveMode === "existing" && !effectiveVideoId) {
      setError(mustAttach ? "Choose the script this was made from" : "Choose the script to revise");
      return;
    }
    // Only a revision has something to have changed. A first cut on a card is
    // new work, and demanding a change summary for it asked about a previous
    // version that does not exist.
    if (isRevision && changeSummary.trim().length === 0) {
      setError("Describe what changed in this version");
      return;
    }

    onEnqueue([file], {
      videoId: effectiveMode === "existing" ? effectiveVideoId : undefined,
      videoTitle: effectiveMode === "new" ? title.trim() || file.name : undefined,
      changeSummary: changeSummary.trim(),
      clientReviewType: reviewType,
    });

    close();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{forVideo ? "Upload a new version" : "New asset"}</DialogTitle>
          <DialogDescription>
            {forVideo ? (
              <>
                {pickedKind && nextOnItsLine ? (
                  <>
                    This becomes {KIND_LABEL[pickedKind].toLowerCase()} v{nextOnItsLine} of{" "}
                  </>
                ) : (
                  <>Adding to </>
                )}
                <span className="font-medium text-foreground">{forVideo.title}</span>.
                {pickedKind ? null : " Which version it becomes depends on the file."}
              </>
            ) : (
              // Said plainly, because the old wording invited exactly the
              // mistake the rule refuses: it offered to start an asset from a
              // video, and everything starts from a script.
              "A script starts an asset. Video, audio and images join a script the client has approved."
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
                if (chosen && !title) setTitle(stripExtension(chosen.name));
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

          {/* Only a script can be either thing. Asking about the rest would be
              a question with one possible answer. */}
          <div className={cn("flex flex-col gap-2", (forVideo || mustAttach) && "hidden")}>
            <Label htmlFor="version-mode">This script is</Label>
            <Select value={mode} onValueChange={(value) => setMode(value as "new" | "existing")}>
              <SelectTrigger id="version-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="new">A new asset, starting from this script</SelectItem>
                <SelectItem value="existing" disabled={revisable.length === 0}>
                  A rewrite of a script already here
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
              {/* Named for what the person is actually choosing. Attaching a
                  cut is not picking "an asset" out of a list — it is saying
                  which script the cut was made from. */}
              <Label htmlFor="version-video">{mustAttach ? "Made from the script" : "Script"}</Label>
              {nowhereToPutIt ? (
                <p
                  role="alert"
                  className="rounded-md border border-warning/40 bg-warning/5 px-2 py-1.5 text-xs text-warning"
                >
                  No script here has been approved yet. A {KIND_LABEL[pickedKind!].toLowerCase()}{" "}
                  joins a script once the client has approved it — upload the script first, or wait
                  for the decision on one already in review.
                </p>
              ) : (
                <Select value={videoId} onValueChange={setVideoId}>
                  {/* Titles run to 200 characters; without a cap the trigger
                      grows to fit one and takes the dialog with it. */}
                  {/* The trigger draws its own text. Radix otherwise clones the
                      chosen item into it, and the item carries what is already
                      on the card — which belongs in the list, not in a
                      one-line control that a long name then pushes wider. */}
                  <SelectTrigger id="version-video" className="w-full min-w-0">
                    <SelectValue placeholder="Choose a script" className="truncate">
                      {revisable.find((video) => video.id === videoId)?.title}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {revisable.map((video) => (
                      <SelectItem key={video.id} value={video.id}>
                        {/* One line, and truncating. Radix clones the chosen
                            item into the trigger, so a two-line layout here
                            became two lines in a one-line control — and a long
                            name pushed the dialog 139 pixels wider than itself.

                            Cards are named after the script that made them, so
                            two runs at the same script produce two rows with
                            one name; what is already on each is what tells
                            them apart. */}
                        <span className="block truncate">
                          {video.title}
                          <span className="text-muted-foreground">
                            {" · "}
                            {summarise(video.versions)}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor="version-summary">
              {isRevision ? "What changed" : "Notes (optional)"}
            </Label>
            <Textarea
              id="version-summary"
              value={changeSummary}
              onChange={(event) => setChangeSummary(event.target.value)}
              rows={3}
              maxLength={1000}
              placeholder={
                isRevision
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
          {/* Through `close`, not straight to the prop. Cancel used to reach
              past the clearing and leave the next person the last one's file,
              title and notes. */}
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          {/* A codec the server will refuse is not worth uploading. */}
          <Button onClick={submit} disabled={codecNotice?.verdict === "refused" || nowhereToPutIt}>
            <Upload aria-hidden />
            Upload
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
