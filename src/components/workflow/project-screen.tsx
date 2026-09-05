"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useDropzone } from "react-dropzone";
import { describeCodec, type CodecNotice } from "@/lib/media-probe";
import { toast } from "sonner";
import { ProjectTabs, type ProjectTabKey } from "@/components/workflow/project-tabs";
import { UploadQueuePanel, useUploadQueue } from "@/components/upload/upload-queue";
import { NewVersionDialog } from "@/components/workflow/new-version-dialog";
import {
  ACCEPTED_FORMATS_SENTENCE,
  DROPZONE_ACCEPT,
  formatForFile,
  SCRIPT_FIRST_REFUSAL,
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
 * Dropping a file starts a *new* video. Adding a version to an existing video
 * goes through the dialog, because it needs a change summary and has to be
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
  defaultInternalReviewerIds: string[];
  defaultClientReviewerIds: string[];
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

  // react-dropzone lights the overlay for any drag, including one that started
  // on this page, so the same question is asked before drawing it.

  const onDrop = useCallback(
    (accepted: File[], rejected: readonly { file: File }[]) => {
      if (rejected.length > 0) {
        toast.error(
          `${rejected.length} file${rejected.length === 1 ? "" : "s"} skipped. ${ACCEPTED_FORMATS_SENTENCE}`,
        );
      }

      if (accepted.length === 0) return;

      // Only the file picker reaches this now; dropping files onto the board is
      // gone. One file goes into the dialog, which is where a title, a note and
      // the script it belongs to can be given. Handing it straight to the queue
      // meant anything but a script was refused with nowhere to go.
      if (accepted.length === 1) {
        const chosen = accepted[0];
        setPickedFile(chosen);
        setVersionFor(null);
        setDialogOpen(true);
        // Read here rather than in the dialog: the codec check is asynchronous
        // and an effect that set state from it is exactly what the compiler
        // rules forbid. This is an event handler, so it may simply wait.
        void describeCodec(chosen).then(setPickedNotice);
        return;
      }

      // Several at once is a batch, and a dialog can only ask about one of
      // them. Scripts each open a card; the rest need one to join.
      const scripts = accepted.filter((file) => formatForFile(file)?.kind === "script");
      if (scripts.length > 0) {
        queue.enqueue(scripts, { folderId: props.currentFolderId ?? undefined });
      }
      if (scripts.length < accepted.length) {
        toast.error(SCRIPT_FIRST_REFUSAL);
      }
    },
    [queue, props.currentFolderId],
  );

  const { getInputProps, open } = useDropzone({
    onDrop,
    // Dropping files from outside is not offered. It covered the whole viewport
    // with an invitation while only the board beneath it could actually accept
    // one, so a drop a few pixels off landed nowhere and left the invitation on
    // screen. Uploading is the "New asset" dialog and the picker beside it.
    noDrag: true,
    accept: ACCEPT,
    noClick: true,
    noKeyboard: true,
    disabled: !props.canUpload,
  });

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

  return (
    // No root props any more. With nothing to drop on, react-dropzone is only
    // here for its file input and the `open()` that triggers it — and the root
    // was a liability: react-dropzone answers `disabled` by putting
    // `aria-disabled="true"` on it, and on a root this size that announced
    // every button, link and menu inside the project as disabled to anyone
    // using assistive technology.
    <div className="flex min-h-0 flex-1 flex-col">
      <input {...getInputProps()} data-testid="upload-input" />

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
        defaultInternalReviewerIds={props.defaultInternalReviewerIds}
        defaultClientReviewerIds={props.defaultClientReviewerIds}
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
        // Making something from an approved script is a different act from
        // revising it: the ordinary upload form opens with that script already
        // chosen, and what it produces is an asset of its own.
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
        onEnqueue={(files, options) => queue.enqueue(files, options)}
      />
    </div>
  );
}
