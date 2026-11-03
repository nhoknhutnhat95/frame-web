"use client";

import { useRef, useState } from "react";
import { Info, TriangleAlert, Upload } from "lucide-react";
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
import { describeCodec, type CodecNotice } from "@/lib/media-probe";
import { formatReviewWindow } from "@/lib/format";
import { REVIEW_TIMEOUT_HOURS } from "@/lib/review-window";
import { FILE_INPUT_ACCEPT, formatForFile } from "@/lib/media-kind";
import { nextVersionNumber } from "@/lib/version-lines";
import { KIND_ICON } from "@/components/media/kind-icon";
import { workflowStatusLabel } from "@/components/workflow/workflow-status-badge";
import { cn } from "@/lib/utils";
import type { UploadOptions } from "@/lib/upload-client";
import { TagPicker } from "@/components/workflow/tag-picker";
import type { TagSummaryDto, VideoSummaryDto } from "@/types/workflow-dto";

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
  /** The project's tags, so a card can be filed the moment it is made. */
  tags: TagSummaryDto[];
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
  /** The server's `TRANSCODE`, which decides what a file to be copied is told (D162). */
  transcode: boolean;
  onEnqueue: (files: File[], options: UploadOptions) => void;
}

/**
 * The picker's answer for "made from no script".
 *
 * A value of its own because Radix will not take an empty one for an item, and
 * "none" has to be an item: it is the default, and the way back from a script
 * picked by mistake.
 */
const NO_SCRIPT = "none";

/** A file name without its extension, which is what a card is called by default. */
function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

export function NewVersionDialog({
  open,
  onOpenChange,
  projectId,
  videos,
  forVideo,
  tags,
  initialFile,
  initialVideoId,
  initialCodecNotice,
  transcode,
  onEnqueue,
}: NewVersionDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(initialFile ?? null);
  const [videoId, setVideoId] = useState<string>(initialVideoId ?? "");
  const [title, setTitle] = useState(initialFile ? stripExtension(initialFile.name) : "");
  const [changeSummary, setChangeSummary] = useState("");
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The neutral upload glyph until something is chosen, and again for a file
  // the app does not recognise — which is also the file the server is about to
  // refuse, so the row is already saying something is wrong with it.
  const chosenFormat = file ? formatForFile(file) : null;
  const ChosenIcon = chosenFormat ? KIND_ICON[chosenFormat.kind] : Upload;

  const [codecNotice, setCodecNotice] = useState<CodecNotice | null>(initialCodecNotice ?? null);

  async function inspect(chosen: File) {
    setCodecNotice(await describeCodec(chosen, { transcode }));
  }

  const pickedKind = file ? (formatForFile(file)?.kind ?? null) : null;

  // A card holds one kind of asset, so an upload is one of exactly two things
  // and the dialog is told which by whoever opened it. A version of this asset,
  // or a new asset — and a new asset made from a script is not a version of the
  // script, which is what the old shared-card model kept implying.
  const isNewVersion = forVideo != null;

  // The scripts here, at whatever stage of review. A new video, sound or
  // picture may be filed under one, as what was made from it.
  const startableFrom = videos.filter((video) => video.canStartAssets);

  // Anything but a script may come from a script, and need not. The question is
  // put only when there is a script to name; otherwise there is nothing to ask.
  const mayComeFromScript = pickedKind != null && pickedKind !== "script";
  const asksForScript = !isNewVersion && mayComeFromScript && startableFrom.length > 0;

  // What this becomes on the card it was opened from.
  const nextNumber = forVideo ? nextVersionNumber(forVideo.versions) : null;

  function reset() {
    setFile(null);
    setTitle("");
    setChangeSummary("");
    setTagIds([]);
    setVideoId(initialVideoId ?? "");
    setError(null);
    // It outlived the file it was about: a codec warning from the last pick sat
    // over a dialog with nothing in it.
    setCodecNotice(null);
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
      setError("Chọn một tệp");
      return;
    }
    // Only a version has something to have changed. A new asset is new work,
    // and asking what changed about it named a previous version that does not
    // exist.
    if (isNewVersion && changeSummary.trim().length === 0) {
      setError("Mô tả bản này thay đổi những gì");
      return;
    }

    onEnqueue([file], {
      // The card to act on: the one being revised, or the script this is made
      // from — which the server turns into a card of its own. Neither, and the
      // upload is a card of its own with no script behind it.
      videoId: isNewVersion ? forVideo.id : asksForScript && videoId ? videoId : undefined,
      videoTitle: isNewVersion ? undefined : title.trim() || file.name,
      // A version joins a card that is already filed, so its tags are not this
      // form's to set.
      tagIds: isNewVersion ? undefined : tagIds,
      changeSummary: changeSummary.trim(),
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
          <DialogTitle>{forVideo ? "Tải lên bản mới" : "Nội dung mới"}</DialogTitle>
          <DialogDescription>
            {forVideo ? (
              <>
                Đây sẽ là v{nextNumber} của{" "}
                <span className="font-medium text-foreground">{forVideo.title}</span>.
                {/* Said before the upload rather than discovered after it: a
                    version still waiting on internal review is replaced, and
                    its reviewers get this one instead (D143). */}
                {forVideo.workflowStatus === "pending_internal_review" ? (
                  <span data-testid="replaces-pending">
                    {" "}
                    Bản v{forVideo.currentVersionNumber} đang chờ duyệt nội bộ sẽ được thay bằng bản
                    này.
                  </span>
                ) : null}
              </>
            ) : (
              // Every upload here makes an asset of its own, of any kind. What
              // was made from a script may say so, which files it beside the
              // script on the board; nothing has to.
              "Tải lên kịch bản, video, âm thanh hay hình ảnh. Video, âm thanh và hình ảnh làm ra từ một kịch bản thì chọn kịch bản đó để chúng nằm cạnh nhau."
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="version-file">Tệp</Label>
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
              <span className="min-w-0 truncate">{file ? file.name : "Chọn một tệp…"}</span>
            </Button>

            {codecNotice ? (
              <p
                role="alert"
                className={cn(
                  "flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs",
                  // A refusal stops the upload; a conversion is just information
                  // about a wait. Neither may look like the other.
                  codecNotice.verdict === "refused"
                    ? "border-destructive/40 bg-destructive/5 text-destructive"
                    : "border-border bg-panel text-muted-foreground",
                )}
              >
                {codecNotice.verdict === "refused" ? (
                  <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                ) : (
                  <Info className="mt-px size-3.5 shrink-0" aria-hidden />
                )}
                <span>{codecNotice.message}</span>
              </p>
            ) : null}
          </div>

          {/* A new asset always needs a name, whatever kind it is. It used to
              be asked for only when the upload was starting a card, because a
              cut joined one that already had a name. */}
          <div className={cn("flex flex-col gap-2", isNewVersion && "hidden")}>
            <Label htmlFor="version-title">Tiêu đề</Label>
            <Input
              id="version-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
              placeholder="TVC Chiến dịch hè 30s"
            />
          </div>

          {/* Filed as it is made. A version joins a card that is already filed,
              so the question only belongs on the form that creates one. */}
          {isNewVersion ? null : (
            <TagPicker
              tags={tags}
              selected={tagIds}
              onChange={setTagIds}
              label="Thẻ (không bắt buộc)"
              projectId={projectId}
            />
          )}

          {asksForScript ? (
            <div className="flex flex-col gap-2">
              {/* Named for what the person is actually choosing. Attaching a
                  cut is not picking "an asset" out of a list — it is saying
                  which script the cut was made from, if any. */}
              <Label htmlFor="version-video">Làm ra từ kịch bản (không bắt buộc)</Label>
              <Select
                value={videoId || NO_SCRIPT}
                onValueChange={(value) => setVideoId(value === NO_SCRIPT ? "" : value)}
              >
                {/* Titles run to 200 characters; without a cap the trigger
                    grows to fit one and takes the dialog with it. */}
                {/* The trigger draws its own text. Radix otherwise clones the
                    chosen item into it, and the item carries what is already
                    on the card — which belongs in the list, not in a
                    one-line control that a long name then pushes wider. */}
                <SelectTrigger id="version-video" className="w-full min-w-0">
                  <SelectValue className="truncate">
                    {startableFrom.find((video) => video.id === videoId)?.title ??
                      "Không gắn kịch bản"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_SCRIPT}>Không gắn kịch bản</SelectItem>
                  {startableFrom.map((video) => (
                    <SelectItem key={video.id} value={video.id}>
                      {/* One line, and truncating. Radix clones the chosen
                          item into the trigger, so a two-line layout here
                          became two lines in a one-line control — and a long
                          name pushed the dialog 139 pixels wider than
                          itself. */}
                      <span className="block truncate">
                        {video.title}
                        {/* Where the words have got to, now that a draft can
                            be picked as well as a signed-off script. */}
                        <span className="text-muted-foreground">
                          {" · v"}
                          {video.currentVersionNumber}
                          {video.workflowStatus
                            ? ` · ${workflowStatusLabel(video.workflowStatus)}`
                            : null}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <Label htmlFor="version-summary">
              {isNewVersion ? "Đã thay đổi gì" : "Ghi chú (không bắt buộc)"}
            </Label>
            <Textarea
              id="version-summary"
              value={changeSummary}
              onChange={(event) => setChangeSummary(event.target.value)}
              rows={3}
              maxLength={1000}
              placeholder={
                isNewVersion
                  ? "Cắt bớt đoạn mở, dời logo về 00:03"
                  : "Bất cứ điều gì người duyệt nên biết"
              }
            />
          </div>

          {/* Said rather than asked. There used to be a choice of deadline
              here, and a separate step to send the upload for review; every
              review now has the same three days, and uploading is sending. */}
          <p className="text-xs text-muted-foreground" data-testid="review-window-note">
            Tải lên xong là bản này tới tay người duyệt nội bộ. Mỗi vòng duyệt có{" "}
            {formatReviewWindow(REVIEW_TIMEOUT_HOURS)} — nội bộ trước, rồi tới khách. Vòng nào quá
            hạn mà không ai quyết thì tự duyệt và chuyển tiếp.
          </p>

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <DialogFooter>
          {/* Through `close`, not straight to the prop. Cancel used to reach
              past the clearing and leave the next person the last one's file,
              title and notes. */}
          <Button variant="ghost" onClick={close}>
            Huỷ
          </Button>
          {/* A codec the server will refuse is not worth uploading. */}
          <Button onClick={submit} disabled={codecNotice?.verdict === "refused"}>
            <Upload aria-hidden />
            Tải lên
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
