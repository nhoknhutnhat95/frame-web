"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CloudUpload } from "lucide-react";
import { useDropzone, type DropEvent } from "react-dropzone";
import { toast } from "sonner";
import { describeCodec, type CodecNotice } from "@/lib/media-probe";
import { ProjectTabs, type ProjectTabKey } from "@/components/workflow/project-tabs";
import { UploadQueuePanel, useUploadQueue } from "@/components/upload/upload-queue";
import { NewVersionDialog } from "@/components/workflow/new-version-dialog";
import { isDragEvent, isFileDrag, isUploadSource } from "@/lib/board-drag";
import { planDirectoryUpload, splitPath } from "@/lib/directory-upload";
import {
  ACCEPTED_FORMATS_SENTENCE,
  DROPZONE_ACCEPT,
  formatForFile,
  SCRIPT_FIRST_REFUSAL,
} from "@/lib/media-kind";
import { apiFetch } from "@/lib/api-client";
import type {
  ActivitySummaryDto,
  FolderCrumbDto,
  FolderOptionDto,
  FolderSummaryDto,
  InvitationSummaryDto,
  ProjectMemberSummaryDto,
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
  canManageMembers: boolean;
  canManageTags: boolean;
  folders: FolderSummaryDto[];
  folderBreadcrumb: FolderCrumbDto[];
  folderOptions: FolderOptionDto[];
  currentFolderId: string | null;
  canManageFolders: boolean;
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
  // A file dropped on the board that cannot start a card of its own. It is
  // carried into the dialog rather than refused, because the person is one
  // answer away from being able to upload it.
  const [droppedFile, setDroppedFile] = useState<File | null>(null);
  const [droppedNotice, setDroppedNotice] = useState<CodecNotice | null>(null);

  const queue = useUploadQueue({ projectId: props.projectId });

  // react-dropzone lights the overlay for any drag, including one that started
  // on this page, so the same question is asked before drawing it.
  const [isFileDragActive, setIsFileDragActive] = useState(false);

  const onDrop = useCallback(
    (accepted: File[], rejected: readonly { file: File }[], event: DropEvent) => {
      // Only an external file drag is an upload. Dragging a card around the
      // board is a move, and Chrome hands a dragged thumbnail over as an image
      // file — which arrived here and was reported as a skipped upload.
      if (!isUploadSource(event)) return;

      if (rejected.length > 0) {
        toast.error(
          `${rejected.length} file${rejected.length === 1 ? "" : "s"} skipped. ${ACCEPTED_FORMATS_SENTENCE}`,
        );
      }
      setIsFileDragActive(false);
      if (accepted.length === 0) return;

      // One dragged file goes into the dialog, whatever kind it is. The gesture
      // used to mean two different things — a script uploaded itself and
      // everything else opened a dialog — so the same drag had two outcomes
      // depending on what was in it. The dialog is also where a name and a note
      // can be given, which a straight-to-queue upload never offered.
      if (accepted.length === 1 && isDragEvent(event)) {
        const chosen = accepted[0];
        setDroppedFile(chosen);
        setVersionFor(null);
        setDialogOpen(true);
        // Read here rather than in the dialog: the codec check is asynchronous
        // and an effect that set state from it is exactly what the compiler
        // rules forbid. This is an event handler, so it may simply wait.
        void describeCodec(chosen).then(setDroppedNotice);
        return;
      }

      // Several at once is a different intent — a batch, not one considered
      // upload — and a dialog can only ask about one of them. Scripts each open
      // a card; the rest need a script to join and cannot be placed in bulk.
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

  const { getRootProps, getInputProps, open } = useDropzone({
    onDragEnter: (event) => setIsFileDragActive(isFileDrag(event)),
    onDragLeave: () => setIsFileDragActive(false),
    onDrop,
    accept: ACCEPT,
    noClick: true,
    noKeyboard: true,
    disabled: !props.canUpload,
  });

  // --- Uploading a whole directory ----------------------------------------
  const directoryInput = useRef<HTMLInputElement>(null);

  /**
   * Rebuilds the picked directory as folders, then uploads into them.
   *
   * Folders are created shallowest first, so a parent always exists before its
   * child. A folder that is already there is reused rather than reported as a
   * clash: the person asked for this shape to exist, not for it to be new.
   */
  const uploadDirectory = useCallback(
    async (picked: File[]) => {
      // Each file in a picked folder becomes its own card, and a card begins
      // with its script — so the same rule applies here as to a single drop.
      const plan = planDirectoryUpload(picked, (file) => formatForFile(file)?.kind === "script");

      if (plan.files.length === 0) {
        toast.error(SCRIPT_FIRST_REFUSAL);
        return;
      }

      // Where each path lives, once it exists. "" is wherever the pick landed.
      const folderIdByPath = new Map<string, string | null>([["", props.currentFolderId]]);

      for (const path of plan.folderPaths) {
        const { parentPath, name } = splitPath(path);
        const parentId = folderIdByPath.get(parentPath) ?? null;
        try {
          const created = await apiFetch<{ id: string }>(
            `/api/projects/${props.projectId}/folders`,
            { method: "POST", body: { name, parentFolderId: parentId ?? "root" } },
          );
          folderIdByPath.set(path, created.id);
        } catch {
          // Most likely it already exists. Find it rather than stopping.
          const existing = props.folderOptions.find(
            (folder) =>
              folder.name.toLocaleLowerCase() === name.toLocaleLowerCase() &&
              (folder.parentFolderId ?? null) === parentId,
          );
          if (!existing) {
            toast.error(`Could not create the folder "${name}".`);
            return;
          }
          folderIdByPath.set(path, existing.id);
        }
      }

      for (const entry of plan.files) {
        queue.enqueue([entry.file], {
          folderId: folderIdByPath.get(entry.folderPath) ?? undefined,
        });
      }

      if (plan.skipped > 0) {
        toast.info(
          `${plan.skipped} file${plan.skipped === 1 ? "" : "s"} skipped. ${SCRIPT_FIRST_REFUSAL}`,
        );
      }
      router.refresh();
    },
    [props.projectId, props.currentFolderId, props.folderOptions, queue, router],
  );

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
        video.processingStatus != null &&
        video.processingStatus !== "ready" &&
        video.processingStatus !== "error",
    );
  useEffect(() => {
    if (!hasPending) return;
    const timer = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(timer);
  }, [hasPending, router]);

  return (
    // The dropzone wraps the whole screen, so its props go on only for somebody
    // who may actually drop something. react-dropzone answers `disabled` by
    // putting `aria-disabled="true"` on its root — and on a root this size that
    // announces every button, link and menu inside the project as disabled to
    // anyone using assistive technology, and to anything else that reads ARIA.
    <div className="flex min-h-0 flex-1 flex-col" {...(props.canUpload ? getRootProps() : {})}>
      <input {...getInputProps()} data-testid="upload-input" />
      <input
        ref={directoryInput}
        type="file"
        // Not a React prop, and not in every browser. Chrome, Edge and Safari
        // honour it; where it is absent the picker falls back to files, which
        // still uploads them, just without the folders.
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        multiple
        hidden
        data-testid="upload-directory-input"
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (picked.length > 0) void uploadDirectory(picked);
        }}
      />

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
        canManageMembers={props.canManageMembers}
        canManageTags={props.canManageTags}
        canCreateVideo={props.canUpload}
        viewerId={props.viewerId}
        folders={props.folders}
        folderBreadcrumb={props.folderBreadcrumb}
        folderOptions={props.folderOptions}
        currentFolderId={props.currentFolderId}
        canManageFolders={props.canManageFolders}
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
                setDialogOpen(true);
              }
            : undefined
        }
        onUploadAsset={open}
        onUploadDirectory={() => directoryInput.current?.click()}
      />

      {isFileDragActive && props.canUpload ? (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-panel px-16 py-12">
            <CloudUpload className="size-8 text-primary" aria-hidden />
            {/* Every kind is welcome here; what differs is where it lands. The
                old wording named only the script, which read as a refusal of
                the file the person was already holding. */}
            <p className="text-lg font-medium">Drop a file to start</p>
            <p className="text-sm text-muted-foreground">
              A script opens a new asset. Video, audio and images join one.
            </p>
          </div>
        </div>
      ) : null}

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
        key={droppedFile ? `${droppedFile.name}:${droppedFile.size}` : "picked-here"}
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setVersionFor(null);
            setDroppedFile(null);
            setDroppedNotice(null);
          }
        }}
        projectId={props.projectId}
        videos={props.videos}
        forVideo={versionFor}
        initialFile={droppedFile}
        initialCodecNotice={droppedNotice}
        onEnqueue={(files, options) => queue.enqueue(files, options)}
      />
    </div>
  );
}
