"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useDropzone } from "react-dropzone";
import { Loader2, Upload } from "lucide-react";
import type { CodecNotice } from "@/lib/media-probe";
import { toast } from "sonner";
import { useFileDrop } from "@/hooks/use-file-drop";
import { useFileReading } from "@/hooks/use-file-reading";
import { useProjectRefresh } from "@/hooks/use-project-refresh";
import { ProjectTabs, type ProjectTabKey } from "@/components/workflow/project-tabs";
import { UploadQueuePanel, useUploadQueue } from "@/components/upload/upload-queue";
import { UploadsHereProvider, uploadsHereFrom } from "@/components/upload/uploads-here";
import { NewVersionDialog } from "@/components/workflow/new-version-dialog";
import {
  ACCEPTED_FORMATS_SENTENCE,
  DROPZONE_ACCEPT,
  isAcceptedFile,
  LEGACY_DOC_REFUSAL,
  looksLikeLegacyDoc,
} from "@/lib/media-kind";
import type {
  ActivitySummaryDto,
  FolderCrumbDto,
  FolderOptionDto,
  FolderSummaryDto,
  InvitationSummaryDto,
  ProjectMemberSummaryDto,
  ProjectRoleDto,
  TagSummaryDto,
  VideoSummaryDto,
} from "@/types/workflow-dto";

/**
 * The project screen: drag-and-drop upload wrapped around the tabbed overview.
 *
 * Dropping files from the computer anywhere on it starts *new* assets, in the
 * folder being looked at (D155). Adding a version to an existing asset goes
 * through the dialog, because it needs a change summary and has to be
 * validated against the current workflow state first.
 */

const ACCEPT = DROPZONE_ACCEPT;

interface ProjectScreenProps {
  projectId: string;
  projectName: string;
  activeTab: ProjectTabKey;
  videos: VideoSummaryDto[];
  tags: TagSummaryDto[];
  members: ProjectMemberSummaryDto[];
  invitations: InvitationSummaryDto[];
  activity: ActivitySummaryDto[];
  activityCursor: string | null;
  canUpload: boolean;
  canViewMembers: boolean;
  canManageMembers: boolean;
  /** What the viewer holds in this project, for the badge in the header. */
  viewerRoles: ProjectRoleDto[];
  canManageTags: boolean;
  isProjectArchived: boolean;
  projectAssetCount: number;
  canArchiveProject: boolean;
  canDeleteProject: boolean;
  folders: FolderSummaryDto[];
  folderBreadcrumb: FolderCrumbDto[];
  folderOptions: FolderOptionDto[];
  currentFolderId: string | null;
  canManageFolders: boolean;
  canAssignTags: boolean;
  canEditVideos: boolean;
  canAdministerVideos: boolean;
  canDeleteOwnDraft: boolean;
  canRate: boolean;
  viewerId: string | null;
  /** The server's `TRANSCODE`, for what an upload is told about its file (D162). */
  transcode: boolean;
}

export function ProjectScreen(props: ProjectScreenProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [dialogOpen, setDialogOpen] = useState(false);
  // Set when the dialog was opened from a card, which already names its target.
  const [versionFor, setVersionFor] = useState<VideoSummaryDto | null>(null);
  // A file chosen through the board's picker, carried into the dialog so the
  // questions it raises can be put rather than refused.
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [pickedNotice, setPickedNotice] = useState<CodecNotice | null>(null);
  // The card an upload was started from, when that upload is not a revision.
  const [preselectedScript, setPreselectedScript] = useState<string | null>(null);
  const queue = useUploadQueue({ projectId: props.projectId });

  // One file is read before its dialog opens, which then opens once, whole.
  const { readingName, read } = useFileReading((chosen, notice) => {
    setPickedFile(chosen);
    setPickedNotice(notice);
    setVersionFor(null);
    setDialogOpen(true);
  }, props.transcode);

  const takeFiles = useCallback(
    (accepted: File[], rejected: readonly { file: File }[], wasDropped: boolean) => {
      if (rejected.length > 0) {
        toast.error(
          rejected.some(({ file }) => looksLikeLegacyDoc(file))
            ? LEGACY_DOC_REFUSAL
            : `Bỏ qua ${rejected.length} tệp không tải lên được. ${ACCEPTED_FORMATS_SENTENCE}`,
        );
      }

      if (accepted.length === 0) return;

      // From the picker, or dropped from the computer (D155). One file goes into
      // the dialog, which is where a title, a note and the script it came from,
      // if any, can be given.
      if (accepted.length === 1) {
        // A drop is read in the box that invited it, from the moment it lands.
        read(accepted[0], { atOnce: wasDropped });
        return;
      }

      // Several at once is a batch, and a dialog can only ask about one of
      // them. Each becomes a card of its own, named after its file, whatever
      // kind it is: nothing has to come from a script any more. Filing one under
      // a script is a single-file act, through the dialog.
      queue.enqueue(accepted, { folderId: props.currentFolderId ?? undefined });
    },
    [queue, read, props.currentFolderId],
  );

  const onDrop = useCallback(
    (accepted: File[], rejected: readonly { file: File }[]) => takeFiles(accepted, rejected, false),
    [takeFiles],
  );

  const { getInputProps, open } = useDropzone({
    onDrop,
    // The picker only. Its drag handling covered one region under a full-screen
    // invitation, so a drop a few pixels off landed nowhere and left the
    // invitation up (D074); dropping is `useFileDrop` below, heard on the
    // whole window instead.
    noDrag: true,
    accept: ACCEPT,
    noClick: true,
    noKeyboard: true,
    disabled: !props.canUpload,
  });

  // Files from the computer, dropped anywhere on the project (D155): the same
  // path the picker takes, sorted into what can go up and what cannot.
  const takeDroppedFiles = useCallback(
    (files: File[]) =>
      takeFiles(
        files.filter(isAcceptedFile),
        files.filter((file) => !isAcceptedFile(file)).map((file) => ({ file })),
        true,
      ),
    [takeFiles],
  );
  const isDraggingFiles = useFileDrop({ enabled: props.canUpload, onFiles: takeDroppedFiles });
  const dropTarget = props.currentFolderId ? (props.folderBreadcrumb.at(-1)?.name ?? null) : null;

  // --- Uploading a whole directory ----------------------------------------

  // The rail upload action routes here with ?upload=1.
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (autoOpenedRef.current) return;
    if (searchParams.get("upload") !== "1" || !props.canUpload) return;
    autoOpenedRef.current = true;
    open();
    router.replace(`/projects/${props.projectId}`, { scroll: false });
  }, [searchParams, props.canUpload, props.projectId, open, router]);

  // Refresh while anything is still processing so cards flip to ready.
  // The upload queue only covers the browser half; ffprobe and the poster run
  // on the server after the last chunk lands, so the card state matters too.
  const hasPending =
    queue.items.some((item) =>
      ["queued", "preparing", "uploading", "finalizing"].includes(item.phase),
    ) ||
    props.videos.some(
      (video) =>
        (video.processingStatus != null &&
          video.processingStatus !== "ready" &&
          video.processingStatus !== "error") ||
        // A processed version whose playable copies are still being made is
        // as much a thing to wait for as one still being probed.
        video.playback === "preparing",
    );
  useEffect(() => {
    if (!hasPending) return;
    const timer = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(timer);
  }, [hasPending, router]);

  // And what everybody else does in the project, without a reload (D159).
  useProjectRefresh();

  // How far this browser has got with each card it is filling, for the card
  // itself to say — to this person only (D163).
  const uploadsHere = useMemo(() => uploadsHereFrom(queue.items), [queue.items]);

  return (
    <UploadsHereProvider value={uploadsHere}>
      {/* No root props any more. With nothing to drop on, react-dropzone is
          only here for its file input and the `open()` that triggers it — and
          the root was a liability: react-dropzone answers `disabled` by putting
          `aria-disabled="true"` on it, and on a root this size that announced
          every button, link and menu inside the project as disabled to anyone
          using assistive technology. */}
      <div className="flex min-h-0 flex-1 flex-col">
        <input {...getInputProps()} data-testid="upload-input" />

        {/* One box, where the dialog is about to be: it invites a drop, then,
          once something lands, says the file is being read until the dialog
          takes its place (D155). Never in the way of the drop it invites: the
          drag goes straight through to the page, which takes it wherever it
          lands. */}
        {readingName || isDraggingFiles ? (
          <div
            role={readingName ? "status" : undefined}
            aria-hidden={readingName ? undefined : true}
            data-testid={readingName ? "file-reading" : "file-drop-invitation"}
            className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-6"
          >
            <div className="flex w-72 max-w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-primary bg-panel px-8 py-8 text-center shadow-lg">
              {readingName ? (
                <>
                  <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
                  <p className="text-base font-medium">Đang đọc tệp…</p>
                  <p className="w-full truncate text-sm text-muted-foreground">{readingName}</p>
                </>
              ) : (
                <>
                  <Upload className="size-8 text-primary" aria-hidden />
                  <p className="text-base font-medium">Thả để tải lên</p>
                  <p className="w-full truncate text-sm text-muted-foreground">
                    {dropTarget ? `vào thư mục “${dropTarget}”` : `vào “${props.projectName}”`}
                  </p>
                </>
              )}
            </div>
          </div>
        ) : null}

        <ProjectTabs
          projectId={props.projectId}
          projectName={props.projectName}
          activeTab={props.activeTab}
          videos={props.videos}
          tags={props.tags}
          members={props.members}
          invitations={props.invitations}
          activity={props.activity}
          activityCursor={props.activityCursor}
          canViewMembers={props.canViewMembers}
          canManageMembers={props.canManageMembers}
          viewerRoles={props.viewerRoles}
          canManageTags={props.canManageTags}
          isProjectArchived={props.isProjectArchived}
          projectAssetCount={props.projectAssetCount}
          canArchiveProject={props.canArchiveProject}
          canDeleteProject={props.canDeleteProject}
          canCreateVideo={props.canUpload}
          viewerId={props.viewerId}
          folders={props.folders}
          folderBreadcrumb={props.folderBreadcrumb}
          folderOptions={props.folderOptions}
          currentFolderId={props.currentFolderId}
          canManageFolders={props.canManageFolders}
          canAssignTags={props.canAssignTags}
          canEditVideos={props.canEditVideos}
          canAdministerVideos={props.canAdministerVideos}
          canDeleteOwnDraft={props.canDeleteOwnDraft}
          canRate={props.canRate}
          onCreateVideo={() => {
            setVersionFor(null);
            setDialogOpen(true);
          }}
          // Gated on the capability, not merely on the handler existing: an
          // internal reviewer may open a card's menu but may not upload at all,
          // and the server refuses them either way.
          onUploadVersion={
            props.canUpload
              ? (video) => {
                  setVersionFor(video);
                  setPreselectedScript(null);
                  setDialogOpen(true);
                }
              : undefined
          }
          // Making something from a script is a different act from revising it:
          // the ordinary upload form opens with that script already chosen, and
          // what it produces is an asset of its own.
          onStartAsset={
            props.canUpload
              ? (video) => {
                  setVersionFor(null);
                  setPreselectedScript(video.id);
                  setDialogOpen(true);
                }
              : undefined
          }
          onUploadAsset={open}
        />

        <UploadQueuePanel
          items={queue.items}
          onCancel={queue.cancel}
          onRetry={queue.retry}
          onDismiss={queue.dismiss}
          onClearFinished={queue.clearFinished}
        />

        <NewVersionDialog
          // Remounts when a different file is handed in, which is how the dialog
          // takes its initial state from props without an effect that sets it.
          key={`${pickedFile ? `${pickedFile.name}:${pickedFile.size}` : "picked-here"}:${preselectedScript ?? ""}`}
          open={dialogOpen}
          tags={props.tags}
          onOpenChange={(open) => {
            setDialogOpen(open);
            if (!open) {
              setVersionFor(null);
              setPickedFile(null);
              setPickedNotice(null);
              setPreselectedScript(null);
            }
          }}
          projectId={props.projectId}
          videos={props.videos}
          forVideo={versionFor}
          initialFile={pickedFile}
          initialVideoId={preselectedScript ?? undefined}
          initialCodecNotice={pickedNotice}
          transcode={props.transcode}
          onEnqueue={(files, options) =>
            queue.enqueue(files, {
              ...options,
              // A new asset goes where the board is looking, as a batch always
              // has; a version joins its card wherever that is filed (D155).
              folderId: versionFor ? undefined : (props.currentFolderId ?? undefined),
            })
          }
        />
      </div>
    </UploadsHereProvider>
  );
}
