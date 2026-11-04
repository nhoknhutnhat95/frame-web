import "server-only";
import { ObjectId, type Filter } from "mongodb";
import { DEFAULT_ASSET_SORT, LIST_PAGE_SIZE } from "@/lib/constants";
import { NAME_COLLATION } from "@/server/db/collation";
import { conflict, ERROR_CODES, notFound, validationFailed } from "@/lib/errors";
import { linkHost } from "@/lib/script-links";
import { logger } from "@/lib/logger";
import { mayUploadNewVersion } from "@/lib/video-versioning";
import { deleteRemoves } from "@/lib/video-deletion";
import { internalDueAtOf } from "@/server/workflow/transition-policy";
import { mediaKindOf, type MediaKind } from "@/lib/media-kind";
import type { ProjectRole } from "@/server/db/collections";
import {
  assetsCollection,
  commentsCollection,
  feedbackResolutionsCollection,
  reviewRequestsCollection,
  shareLinksCollection,
  tagsCollection,
  uploadSessionsCollection,
  videosCollection,
  type AssetDocument,
  type AssetStatus,
  type AssetVersionDocument,
  type ClientReviewRequestDocument,
  type ProjectDocument,
  type VideoDocument,
  type VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import {
  allOf,
  cursorFilter,
  decodeCursor,
  encodeCursor,
  sortSpec,
  type CursorField,
} from "@/server/db/cursor";
import { idToString, serializeAsset } from "@/server/db/serialize";
import { resolveUserNames } from "@/server/db/users";
import { assertReviewersAreMembers } from "@/server/projects/reviewer-assignment";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { clientViewOf, hasReachedClient } from "@/server/workflow/transition-policy";
import { NO_RATING, ratingsFor, type RatingSummary } from "@/server/videos/rating-service";
import { uploadStateOf, type UploadState } from "@/server/upload/upload-state";
import type { AssetDto } from "@/types/dto";

/**
 * Videos: the logical unit of content. A video owns an ordered list of
 * versions, and the project browser lists videos rather than files, so ten
 * revisions of one advert appear as one card and not ten.
 */

export const MAX_TAGS_PER_VIDEO = 20;

export interface VideoVersionOptionDto {
  id: string;
  versionNumber: number;
  /**
   * Which line this version is on. Numbers repeat across kinds — a card's
   * script and its first cut are both v1 — so a list that spans them says the
   * number and the kind or it says nothing at all.
   */
  kind: MediaKind;
  byteSize: number;
  createdAt: string;
  isCurrent: boolean;
  isApproved: boolean;
}

export interface VideoDto {
  id: string;
  projectId: string;
  title: string;
  description: string;
  lifecycleStatus: VideoDocument["lifecycleStatus"];
  tagIds: string[];
  /** Null at the project root. */
  folderId: string | null;
  /** Bytes across every version, for the size a folder reports. */
  byteSize: number;
  /** Every version this viewer may download, newest first. */
  versions: VideoVersionOptionDto[];
  currentVersionId: string | null;
  currentVersionNumber: number;
  approvedVersionId: string | null;
  approvedVersionNumber: number | null;
  workflowStatus: VideoVersionWorkflowStatus | null;
  /**
   * For a client: the version they are shown is one the team is now revising,
   * so the card says "Đang sửa" rather than the version's own status (D148).
   * Always false for anybody else, who sees the newest version itself.
   */
  isBeingRevised: boolean;
  /** What the current version is: a video, a sound, or a picture. */
  kind: MediaKind;
  posterUrl: string | null;
  /** Null for anything without a timeline, which is to say for images. */
  durationMs: number | null;
  /**
   * Pixel size of the current version. What a card shows in place of a
   * duration for an image, which has size but no length.
   */
  width: number | null;
  height: number | null;
  /** Processing state of the current version; a card is only openable at "ready". */
  processingStatus: AssetStatus | null;
  /** Why processing failed, in words, when it did. */
  processingError: string | null;
  /** Whether it can be watched right now; the DTO says why this is its own word. */
  playback: "ready" | "preparing" | "unplayable";
  /** How the upload that makes its first version is going, while it has none (D163). */
  uploadState: UploadState | null;
  createdByName: string | null;
  /** Who uploaded it, so the delete rule can ask whether it is theirs. */
  createdById: string;
  /**
   * What deleting this card would take: its newest version, or all of it.
   *
   * Computed here rather than counted on screen, because the list of versions a
   * card carries is only the downloadable ones — a v2 still processing is
   * missing from it, and a card that thought it had one version would offer to
   * delete the lot.
   */
  deleteRemoves: "version" | "asset";
  internalReviewerIds: string[];
  clientReviewerIds: string[];
  unresolvedFeedbackCount: number;
  /** Set when the approval came from the deadline worker, not from a person. */
  isAutoApproved: boolean;
  /** The deadline the current stage runs against, of either stage. */
  reviewClock: {
    stage: "internal" | "client";
    dueAt: string;
    isOverdue: boolean;
    /** What was left when this was answered, for the render before a clock. */
    msRemaining: number;
    hasResponded: boolean;
  } | null;
  /** Whoever the current stage is waiting on, by display name. */
  /** Who made the final approval; null when the worker did it. */
  approvedByName: string | null;
  waitingOnIds: string[];
  /**
   * Whether it is the viewer's turn. Answered on the server because an
   * unassigned stage depends on the roles they hold, which the screen does not
   * carry.
   */
  isWaitingOnViewer: boolean;
  /** Whether this card can take another version of what it already is. */
  acceptsVersion: boolean;
  /**
   * Whether a new asset can be started from this card — a script, at any
   * stage. What it makes is an asset of its own, not a version here.
   */
  canStartAssets: boolean;
  /** The script this was made from, for grouping. Null on a script itself. */
  scriptVideoId: string | null;
  /** Set on a card that is only a web address, opened in a new tab (D154). */
  link: { url: string; host: string } | null;
  /** The average score, how many gave one, and what the viewer gave. */
  rating: RatingSummary;
  waitingOnNames: string[];

  updatedAt: string;
  createdAt: string;
}

export interface VideoSortOption extends CursorField {
  field: "updatedAt" | "title" | "createdAt";
}

const SORT_OPTIONS: Record<string, VideoSortOption> = {
  "updated-desc": { field: "updatedAt", direction: -1 },
  "updated-asc": { field: "updatedAt", direction: 1 },
  "name-asc": { field: "title", direction: 1, byName: true },
  "name-desc": { field: "title", direction: -1, byName: true },
  "created-desc": { field: "createdAt", direction: -1 },
  // Was missing, so "oldest first" fell through to the default and came back
  // in name order — the mobile board's "Ngày tải lên, A đến Z" changed nothing.
  "created-asc": { field: "createdAt", direction: 1 },
};

export interface ListVideosInput {
  projectId: ObjectId;
  /**
   * Which folder to list. `undefined` means every folder, which is what a
   * search or a filter wants: narrowing to one folder while filtering would
   * hide the matches the person is looking for.
   */
  folderId?: ObjectId | null;
  tagIds?: ObjectId[];
  workflowStatuses?: VideoVersionWorkflowStatus[];
  search?: string;
  sort?: string;
  limit?: number;
  cursor?: string;
  /** Who is asking, so each video can say whether it is waiting on them. */
  viewer?: VideoViewer;
  /** Client reviewers only ever see videos that reached the client stage. */
  clientVisibleOnly?: boolean;
  /** Restricts to videos where the user is the named reviewer. */
  assignedToUserId?: string;
  assignedAs?: "internal" | "client";
}

/**
 * Whether a version can be watched right now.
 *
 * "Ready" needs something playable: the original for most files, a rendition
 * for a master no browser plays. Until that rendition exists the answer is
 * "preparing", and a card that said it could not be played during that minute
 * would be telling somebody their upload had failed when it had not.
 *
 * So is a card with no version at all while its upload is still on its way
 * (D163). Only one whose upload stopped has nothing coming.
 */
function playbackOf(
  current:
    | Pick<AssetDocument, "status" | "originalPlayable" | "renditions" | "renditionStatus">
    | null
    | undefined,
  uploadState: UploadState | null = null,
): VideoDto["playback"] {
  if (!current) {
    return uploadState === "uploading" || uploadState === "processing" ? "preparing" : "unplayable";
  }
  if (current.status === "error") return "unplayable";
  if (current.status !== "ready") return "preparing";
  if (current.originalPlayable !== false) return "ready";
  if ((current.renditions ?? []).length > 0) return "ready";
  return current.renditionStatus === "error" ? "unplayable" : "preparing";
}

/** The reason a version cannot be watched, when there is one to give. */
function processingErrorOf(
  current:
    | Pick<
        AssetDocument,
        "status" | "errorMessage" | "originalPlayable" | "renditions" | "renditionStatus"
      >
    | null
    | undefined,
): string | null {
  if (!current) return null;
  if (current.status === "error") return current.errorMessage ?? null;
  // The master is unplayable and the copies could not be made: the one case
  // where a fully processed version has nothing to show, and it needs saying.
  if (
    current.originalPlayable === false &&
    (current.renditions ?? []).length === 0 &&
    current.renditionStatus === "error"
  ) {
    return "Không dựng được bản phát được từ tệp này. Hãy xuất lại thành MP4 (H.264) rồi tải lên làm phiên bản mới.";
  }
  return null;
}

export async function listVideos(
  input: ListVideosInput,
): Promise<{ items: VideoDto[]; nextCursor: string | null }> {
  const videos = await videosCollection();
  const limit = Math.min(input.limit ?? LIST_PAGE_SIZE, 100);
  // The same default the board draws itself with. A screen ordered one way
  // while the API answers another is a bug nobody sees until the second page
  // arrives out of order, so both read it from the one constant.
  const sortField =
    SORT_OPTIONS[input.sort ?? DEFAULT_ASSET_SORT] ?? SORT_OPTIONS[DEFAULT_ASSET_SORT];
  const cursor = decodeCursor(input.cursor);

  const filter: Filter<VideoDocument> = {
    projectId: input.projectId,
    lifecycleStatus: "active",
  };

  if (input.folderId !== undefined) {
    // A pre-folders video has no folderId at all, and belongs at the root
    // alongside the ones explicitly set to null.
    filter.folderId = input.folderId === null ? { $in: [null, undefined] } : input.folderId;
  }

  if (input.tagIds && input.tagIds.length > 0) filter.tagIds = { $in: input.tagIds };

  if (input.assignedToUserId && input.assignedAs) {
    filter[input.assignedAs === "internal" ? "internalReviewerIds" : "clientReviewerIds"] =
      input.assignedToUserId;
  }

  // A search across two fields is an `$or`, and so is the keyset. Assigned one
  // after the other, the search replaces the cursor — and a board that has been
  // searched then answers "load more" with the first page, for ever.
  let matching: Filter<VideoDocument> | null = null;
  if (input.search?.trim()) {
    // Escaped literal, never interpreted as a pattern.
    const pattern = new RegExp(input.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    matching = { $or: [{ title: pattern }, { description: pattern }] };
  }

  Object.assign(
    filter,
    allOf<VideoDocument>(cursorFilter<VideoDocument>(cursor, sortField), matching),
  );

  // The collation goes on the whole query or none of it: the keyset filter
  // above compares titles too, and a cursor that compared them one way while
  // the sort ordered them another would skip rows at every page boundary.
  const found = videos
    .find(filter)
    .sort(sortSpec(sortField))
    .limit(limit + 1);
  const documents = await (sortField.byName ? found.collation(NAME_COLLATION) : found).toArray();

  const hasMore = documents.length > limit;
  const page = hasMore ? documents.slice(0, limit) : documents;
  const last = page[page.length - 1];

  let items = await decorateVideos(page, {
    clientOnly: input.clientVisibleOnly,
    viewer: input.viewer,
  });

  // Workflow status lives on the version, so it is filtered after decoration.
  if (input.workflowStatuses && input.workflowStatuses.length > 0) {
    items = items.filter(
      (video) =>
        video.workflowStatus != null && input.workflowStatuses!.includes(video.workflowStatus),
    );
  }

  return {
    items,
    nextCursor:
      hasMore && last
        ? encodeCursor(sortField.field === "title" ? last.title : last[sortField.field], last._id)
        : null,
  };
}

/**
 * The deadline whichever stage this is at is running against.
 *
 * Two stages, one clock, because a card has room for one and the person
 * reading it wants the next thing that will happen on its own — not a lesson
 * in which stage owns which timer. Internal is computed from when it was
 * submitted; the client's is stored, because the hours were snapshotted at
 * submit time so a later policy change cannot move a deadline already running.
 *
 * Null wherever nothing is counting: a draft, changes requested, an approval.
 * Those are waiting on a person, and inventing a deadline for them would be a
 * number the server would not act on.
 */
function reviewClockFor(
  current: AssetVersionDocument | undefined,
  status: VideoVersionWorkflowStatus | null,
  request: ClientReviewRequestDocument | undefined,
  now: Date,
): VideoDto["reviewClock"] {
  const internalDueAt = current ? internalDueAtOf(current) : null;
  if (status === "pending_internal_review" && internalDueAt) {
    const dueAt = internalDueAt;
    return {
      stage: "internal",
      dueAt: dueAt.toISOString(),
      isOverdue: dueAt.getTime() <= now.getTime(),
      msRemaining: dueAt.getTime() - now.getTime(),
      // Nobody but the reviewers can stop this one, and doing so is a decision.
      hasResponded: false,
    };
  }

  if (status === "pending_client_review" && request && request.status !== "cancelled") {
    return {
      stage: "client",
      dueAt: request.dueAt.toISOString(),
      isOverdue: request.dueAt.getTime() <= now.getTime(),
      msRemaining: request.dueAt.getTime() - now.getTime(),
      hasResponded: request.status === "responded",
    };
  }

  return null;
}

/**
 * Who the current stage is waiting on.
 *
 * An empty list is meaningful rather than missing: at the review stages it says
 * the video names nobody, so anyone holding the role may act. The card renders
 * that as "any internal reviewer" instead of pretending it knows a name.
 */
/** Who has to act next, by name. */
function waitingOn(video: VideoDocument, status: VideoVersionWorkflowStatus | null): string[] {
  switch (status) {
    case "pending_internal_review":
      return video.internalReviewerIds;
    case "pending_client_review":
      return video.clientReviewerIds;
    // The ball is back with whoever has to make the change.
    case "draft":
    case "internal_changes_requested":
    case "client_changes_requested":
      return [video.createdBy];
    default:
      return [];
  }
}

/**
 * Which kinds this card could take a new version of, right now.
 *
 * A card holds one line of versions per kind, and the rules differ per line:
 * a line that exists is open only while its newest is a draft or came back for
 * changes, and a line that does not exist yet opens only once the script has
 * been approved. The screen cannot work that out — it sees one status per card —
 * so the answer is computed here and the upload dialog reads it.
 */
/**
 * Whether this card can take another version of what it already is.
 *
 * One kind per card, so this is one question, not one per kind. It briefly was
 * a list — several kinds shared a card then — and every screen that read it had
 * to work out which of them the person meant.
 */
function acceptsVersionOf(
  versions: Array<{ workflowStatus: VideoVersionWorkflowStatus }>,
): boolean {
  const newest = versions[0] ?? null;
  return mayUploadNewVersion(newest?.workflowStatus ?? null);
}

/**
 * Whether a new asset can be started from this card.
 *
 * Any script, at any stage of its review: a cut no longer waits for the words
 * to be signed off, and does not need words at all. What is made is an asset of
 * its own rather than another version of them, and nothing but a script can be
 * made from.
 */
function canStartAssetsFrom(
  versions: Array<{
    workflowStatus: VideoVersionWorkflowStatus;
    kind?: MediaKind | null;
    mimeType?: string;
  }>,
): boolean {
  const newest = versions[0] ?? null;
  if (!newest) return false;
  return mediaKindOf(newest) === "script";
}

/** Who is looking, so a video can answer whether it is their turn. */
export interface VideoViewer {
  userId: string;
  projectRoles: readonly ProjectRole[];
}

/**
 * Whether this video is waiting on the person looking at it.
 *
 * Not the same question as "is the viewer named on it". A review stage with
 * nobody assigned is open to anyone holding the role — the status panel has
 * always said so in words, "any internal reviewer" — but the count read the
 * empty list as "waiting on nobody", so an unassigned review appeared in
 * nobody's tally while being exactly the work somebody needed to do.
 */
function waitsOnViewer(
  video: VideoDocument,
  status: VideoVersionWorkflowStatus | null,
  viewer: VideoViewer | undefined,
): boolean {
  if (!viewer) return false;

  // A draft is the uploader's own work that was never sent on — its file could
  // not be read, or an admin reopened it — and it waits for their next upload.
  // `waitingOn` names them and the card is right to say so, but it is not
  // queued work, and the count sits beside a button that opens the review
  // queue, which has no group that could show a draft. Counting them turned
  // "waiting on you" into "things you have not got round to", a different and
  // much larger number.
  if (status === "draft") return false;

  const named = waitingOn(video, status);
  if (named.length > 0) return named.includes(viewer.userId);

  if (status === "pending_internal_review") {
    return viewer.projectRoles.some(
      (role) => role === "internal_reviewer" || role === "project_admin",
    );
  }
  if (status === "pending_client_review") {
    return viewer.projectRoles.includes("client_reviewer");
  }
  return false;
}

/** What the review queue is made of: on somebody's desk, or back for changes. */
const QUEUE_STATUSES: VideoVersionWorkflowStatus[] = [
  "pending_internal_review",
  "pending_client_review",
  "internal_changes_requested",
  "client_changes_requested",
];

export interface ProjectQueueCounts {
  /** Cards somewhere in review, which is what the queue screen lists. */
  inReview: number;
  /** Of those, the ones it is this person's turn to do something about. */
  waitingOnViewer: number;
}

/**
 * How much of a project is in review, and how much of that is yours.
 *
 * Answered here rather than by the overview screen counting cards itself: the
 * number sits on a row that opens the queue, and a row should not cost a
 * board's worth of data to label. Two queries, both keyed, whatever the size
 * of the project.
 *
 * Read from each card's current version, never from any version carrying the
 * status: an older one keeps whatever it was left at, and counting those would
 * queue work that was superseded weeks ago.
 */
export async function countProjectQueue(
  projectId: ObjectId,
  viewer: VideoViewer,
): Promise<ProjectQueueCounts> {
  const videos = await videosCollection();
  const assets = await assetsCollection();

  const cards = await videos
    .find(
      { projectId, lifecycleStatus: "active", currentAssetId: { $ne: null } },
      {
        projection: {
          currentAssetId: 1,
          internalReviewerIds: 1,
          clientReviewerIds: 1,
          createdBy: 1,
        },
      },
    )
    .toArray();

  if (cards.length === 0) return { inReview: 0, waitingOnViewer: 0 };

  // Cast for the same reason every other read of these fields casts: the
  // workflow fields live on the version shape, which a plain asset row does
  // not carry until it is one.
  const queued = (await assets
    .find(
      {
        _id: { $in: cards.flatMap((card) => (card.currentAssetId ? [card.currentAssetId] : [])) },
        status: { $ne: "deleted" },
        workflowStatus: { $in: QUEUE_STATUSES },
      },
      { projection: { workflowStatus: 1 } },
    )
    .toArray()) as unknown as Array<Pick<AssetVersionDocument, "_id" | "workflowStatus">>;

  const statusById = new Map(
    queued.map((asset) => [asset._id.toHexString(), asset.workflowStatus]),
  );

  let inReview = 0;
  let waitingOnViewer = 0;

  for (const card of cards) {
    const status = card.currentAssetId
      ? statusById.get(card.currentAssetId.toHexString())
      : undefined;
    if (!status) continue;

    inReview += 1;
    if (waitsOnViewer(card, status, viewer)) waitingOnViewer += 1;
  }

  return { inReview, waitingOnViewer };
}

/**
 * Loads the per-video extras in bulk: the current version, its poster and
 * status, the live review request, the names a card shows, and the count of
 * feedback still open. One query per collection, never one per video.
 */
async function decorateVideos(
  videos: VideoDocument[],
  options: { clientOnly?: boolean; viewer?: VideoViewer } = {},
): Promise<VideoDto[]> {
  if (videos.length === 0) return [];

  const assets = await assetsCollection();
  const comments = await commentsCollection();
  // One query for the whole page, like everything else here.
  const ratings = await ratingsFor(
    videos.map((video) => video._id),
    options.viewer?.userId,
  );

  // One pass over every version of everything on this page, doing three jobs:
  // the disk a video occupies, the list of versions a card can offer to
  // download, and — for a client — which version they are shown at all.
  const versionRows = (await assets
    .find(
      { videoId: { $in: videos.map((video) => video._id) }, status: { $ne: "deleted" } },
      {
        projection: {
          _id: 1,
          videoId: 1,
          versionNumber: 1,
          byteSize: 1,
          status: 1,
          workflowStatus: 1,
          clientSubmittedAt: 1,
          createdAt: 1,
          kind: 1,
          mimeType: 1,
        },
      },
    )
    .sort({ _id: -1 })
    .toArray()) as unknown as Array<
    Pick<
      AssetVersionDocument,
      "_id" | "videoId" | "versionNumber" | "workflowStatus" | "clientSubmittedAt"
    > & {
      byteSize: number;
      kind?: MediaKind | null;
      mimeType?: string;
      status: AssetDocument["status"];
      createdAt: Date;
    }
  >;

  // A client reads a video through the versions that reached them and no
  // other: its size, its list of versions and the one it stands on are all
  // theirs, so nothing on the card counts a cut the team still holds (D148).
  const versionsByVideo = new Map<string, typeof versionRows>();
  for (const row of versionRows) {
    if (options.clientOnly && !hasReachedClient(row)) continue;
    const key = row.videoId.toHexString();
    versionsByVideo.set(key, [...(versionsByVideo.get(key) ?? []), row]);
  }
  const bytesByVideo = new Map(
    [...versionsByVideo].map(([key, rows]) => [
      key,
      rows.reduce((total, row) => total + (row.byteSize ?? 0), 0),
    ]),
  );

  // The version each card stands on: the newest for the team, and for a client
  // the newest that reached them — the one being revised, while a newer one is
  // still with the team. A client with none has no card here at all.
  const shown = new Map<string, { id: ObjectId; isBeingRevised: boolean } | null>(
    videos.map((video) => {
      const key = video._id.toHexString();
      if (!options.clientOnly) {
        return [
          key,
          video.currentAssetId ? { id: video.currentAssetId, isBeingRevised: false } : null,
        ];
      }
      const view = clientViewOf(versionsByVideo.get(key) ?? []);
      return [key, view ? { id: view.version._id, isBeingRevised: view.isBeingRevised } : null];
    }),
  );
  const visibleVideos = options.clientOnly
    ? videos.filter((video) => shown.get(video._id.toHexString()) != null)
    : videos;

  const currentIds = visibleVideos
    .map((video) => shown.get(video._id.toHexString())?.id)
    .filter((id): id is ObjectId => id != null);

  const assetIds = [
    ...currentIds,
    ...visibleVideos
      .map((video) => video.approvedAssetId)
      .filter((id): id is ObjectId => id != null),
  ];
  const versionDocs = assetIds.length
    ? ((await assets.find({ _id: { $in: assetIds } }).toArray()) as AssetVersionDocument[])
    : [];
  const versionById = new Map(versionDocs.map((doc) => [doc._id.toHexString(), doc]));

  // Counted in the query, not filtered after: a client-only member must not
  // learn how much internal discussion a version has, and a badge showing "3"
  // discloses that just as surely as the comments themselves would.
  const openCounts = currentIds.length
    ? await comments
        .aggregate<{ _id: ObjectId; count: number }>([
          {
            $match: {
              assetId: { $in: currentIds },
              status: "open",
              ...(options.clientOnly ? { audience: { $in: ["client", "public"] } } : {}),
            },
          },
          { $group: { _id: "$assetId", count: { $sum: 1 } } },
        ])
        .toArray()
    : [];
  const openByAsset = new Map(openCounts.map((entry) => [entry._id.toHexString(), entry.count]));

  // The newest request per current version, whatever its outcome: a completed
  // one still carries whether the approval was automatic, which is the
  // difference between "the client approved this" and "nobody looked at it".
  const requests = await reviewRequestsCollection();
  const requestDocs = currentIds.length
    ? await requests
        .find({ assetId: { $in: currentIds } })
        .sort({ requestNumber: -1 })
        .toArray()
    : [];
  const requestByAsset = new Map<string, (typeof requestDocs)[number]>();
  for (const request of requestDocs) {
    const key = request.assetId.toHexString();
    if (!requestByAsset.has(key)) requestByAsset.set(key, request);
  }

  // Creators and reviewers alike: a card says who a stage is waiting on.
  const approverIds = versionDocs
    .map((version) => version.clientApprovedBy)
    .filter((id): id is string => id != null);

  const names = await resolveUserNames([
    ...videos.flatMap((video) => [
      video.createdBy,
      ...video.internalReviewerIds,
      ...video.clientReviewerIds,
    ]),
    ...approverIds,
  ]);
  const now = new Date();

  // How the upload of each card still without a version is going, so one on
  // its way reads as a wait rather than a failure (D163). The newest session
  // per card. No index for it: sessions expire a day after they open, so the
  // collection holds a day of uploads at most.
  const emptyIds = visibleVideos
    .filter((video) => shown.get(video._id.toHexString()) == null)
    .map((video) => video._id);
  const uploads = await uploadSessionsCollection();
  const sessionDocs = emptyIds.length
    ? await uploads
        .find(
          { videoId: { $in: emptyIds } },
          { projection: { videoId: 1, status: 1, updatedAt: 1, expiresAt: 1, createdAt: 1 } },
        )
        .sort({ createdAt: -1 })
        .toArray()
    : [];
  const sessionByVideo = new Map<string, (typeof sessionDocs)[number]>();
  for (const session of sessionDocs) {
    const key = session.videoId?.toHexString();
    if (key && !sessionByVideo.has(key)) sessionByVideo.set(key, session);
  }

  return visibleVideos.map((video) => {
    const view = shown.get(video._id.toHexString()) ?? null;
    const current = view ? versionById.get(view.id.toHexString()) : undefined;
    const approved = video.approvedAssetId
      ? versionById.get(video.approvedAssetId.toHexString())
      : undefined;

    const status = current?.workflowStatus ?? null;
    const request = current ? requestByAsset.get(current._id.toHexString()) : undefined;
    // Only a card without a version had its sessions read, and a link has none.
    const uploadState = uploadStateOf(sessionByVideo.get(video._id.toHexString()), now);

    const waitingOnIds = waitingOn(video, status);

    return {
      id: idToString(video._id),
      projectId: idToString(video.projectId),
      title: video.title,
      description: video.description,
      lifecycleStatus: video.lifecycleStatus,
      tagIds: video.tagIds.map(idToString),
      folderId: video.folderId ? idToString(video.folderId) : null,
      byteSize: bytesByVideo.get(video._id.toHexString()) ?? 0,
      versions: (versionsByVideo.get(video._id.toHexString()) ?? [])
        // Only what can actually be fetched. For a client reviewer the list
        // already holds only what reached them: listing an internal cut here
        // would disclose it just as surely as showing the cut itself.
        .filter((row) => row.status === "ready")
        .map((row) => ({
          id: idToString(row._id),
          versionNumber: row.versionNumber,
          kind: mediaKindOf(row),
          byteSize: row.byteSize ?? 0,
          createdAt: row.createdAt.toISOString(),
          isCurrent: view?.id.equals(row._id) ?? false,
          isApproved: video.approvedAssetId?.equals(row._id) ?? false,
        })),
      currentVersionId: current ? idToString(current._id) : null,
      currentVersionNumber: current?.versionNumber ?? video.latestVersionNumber,
      approvedVersionId: approved ? idToString(approved._id) : null,
      approvedVersionNumber: approved?.versionNumber ?? null,
      workflowStatus: status,
      isBeingRevised: view?.isBeingRevised ?? false,
      kind: current ? mediaKindOf(current) : "video",
      posterUrl: current?.posterKey ? `/api/assets/${idToString(current._id)}/poster` : null,
      durationMs: current?.durationMs ?? null,
      width: current?.width ?? null,
      height: current?.height ?? null,
      processingStatus: current?.status ?? null,
      // The reason lives in the database and was never shown anywhere, so a
      // rejected codec looked exactly like a slow upload.
      processingError: processingErrorOf(current),
      playback: playbackOf(current, uploadState),
      uploadState,
      createdByName: names.get(video.createdBy) ?? null,
      createdById: video.createdBy,
      // Every version on the line, not the filtered list above: one still
      // processing is as much a thing to peel off as a finished one.
      deleteRemoves: deleteRemoves((versionsByVideo.get(video._id.toHexString()) ?? []).length),
      internalReviewerIds: video.internalReviewerIds,
      clientReviewerIds: video.clientReviewerIds,
      unresolvedFeedbackCount: current ? (openByAsset.get(current._id.toHexString()) ?? 0) : 0,
      isAutoApproved: status === "approved" && request?.status === "auto_approved",
      reviewClock: reviewClockFor(current, status, request, now),
      approvedByName: approved?.clientApprovedBy
        ? (names.get(approved.clientApprovedBy) ?? "Unknown user")
        : null,
      waitingOnIds,
      waitingOnNames: waitingOnIds.map((id) => names.get(id) ?? "Unknown user"),
      isWaitingOnViewer: waitsOnViewer(video, status, options.viewer),
      acceptsVersion: acceptsVersionOf(versionsByVideo.get(video._id.toHexString()) ?? []),
      canStartAssets: canStartAssetsFrom(versionsByVideo.get(video._id.toHexString()) ?? []),
      scriptVideoId: video.scriptVideoId ? idToString(video.scriptVideoId) : null,
      link: video.link ? { url: video.link.url, host: linkHost(video.link.url) } : null,
      rating: ratings.get(video._id.toHexString()) ?? NO_RATING,
      updatedAt: video.updatedAt.toISOString(),
      createdAt: video.createdAt.toISOString(),
    };
  });
}

export async function getVideoDto(
  video: VideoDocument,
  options: { clientOnly?: boolean; viewer?: VideoViewer } = {},
): Promise<VideoDto> {
  const [dto] = await decorateVideos([video], options);
  // Only a client can be left with nothing, and a client is turned away from
  // such a video before it gets here; this is the same answer, said again.
  if (!dto) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");
  return dto;
}

export interface CreateVideoInput {
  /** The script card this was made from, when it is not a script itself. */
  scriptVideoId?: ObjectId | null;
  /** Makes a link card: no file, only this address (D154). */
  link?: { url: string } | null;
  project: ProjectDocument;
  folderId?: ObjectId | null;
  title: string;
  description: string;
  tagIds: ObjectId[];
  internalReviewerIds: string[];
  clientReviewerIds: string[];
  createdBy: string;
}

/**
 * One video by id, for a caller that already knows it may see it.
 *
 * Deliberately not a permission check — the routes that use this have one
 * behind them already. It exists so a log line can name the asset it is about
 * instead of a version number floating on its own.
 */
export async function findVideo(id: ObjectId): Promise<VideoDocument | null> {
  const videos = await videosCollection();
  return videos.findOne({ _id: id });
}

export async function createVideo(input: CreateVideoInput): Promise<VideoDocument> {
  await assertTagsBelongToProject(input.project._id, input.tagIds);
  await assertReviewersAreMembers(
    input.project._id,
    input.internalReviewerIds,
    "internal_reviewer",
  );
  await assertReviewersAreMembers(input.project._id, input.clientReviewerIds, "client_reviewer");

  const videos = await videosCollection();
  const now = new Date();

  const document: VideoDocument = {
    _id: new ObjectId(),
    projectId: input.project._id,
    title: input.title,
    description: input.description,
    lifecycleStatus: "active",
    folderId: input.folderId ?? null,
    tagIds: input.tagIds.slice(0, MAX_TAGS_PER_VIDEO),
    internalReviewerIds: input.internalReviewerIds,
    clientReviewerIds: input.clientReviewerIds,
    // Filled by the first upload; a video with no version is cleaned up —
    // unless it is a link, which never has one (D154).
    currentAssetId: null,
    approvedAssetId: null,
    latestVersionNumber: 0,
    scriptVideoId: input.scriptVideoId ?? null,
    link: input.link ?? null,
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    deletedAt: null,
  };

  await videos.insertOne(document);
  logger.info({
    action: "video.create",
    resourceId: idToString(document._id),
    userId: input.createdBy,
  });
  return document;
}

export interface UpdateVideoInput {
  folderId?: ObjectId | null;
  title?: string;
  description?: string;
  tagIds?: ObjectId[];
  internalReviewerIds?: string[];
  clientReviewerIds?: string[];
  lifecycleStatus?: VideoDocument["lifecycleStatus"];
  /** A new address for a link card; refused on any other (D154). */
  linkUrl?: string;
}

export async function updateVideo(
  video: VideoDocument,
  changes: UpdateVideoInput,
  actorId: string,
): Promise<VideoDocument> {
  if (changes.tagIds) await assertTagsBelongToProject(video.projectId, changes.tagIds);
  if (changes.internalReviewerIds) {
    await assertReviewersAreMembers(
      video.projectId,
      changes.internalReviewerIds,
      "internal_reviewer",
    );
  }
  if (changes.clientReviewerIds) {
    await assertReviewersAreMembers(video.projectId, changes.clientReviewerIds, "client_reviewer");
  }

  const videos = await videosCollection();
  const now = new Date();

  const update: Record<string, unknown> = { updatedAt: now };
  if (changes.title !== undefined) update.title = changes.title;
  if (changes.description !== undefined) update.description = changes.description;
  if (changes.tagIds !== undefined) update.tagIds = changes.tagIds.slice(0, MAX_TAGS_PER_VIDEO);
  if (changes.internalReviewerIds !== undefined) {
    update.internalReviewerIds = changes.internalReviewerIds;
  }
  if (changes.clientReviewerIds !== undefined) {
    update.clientReviewerIds = changes.clientReviewerIds;
  }
  if (changes.lifecycleStatus !== undefined) {
    update.lifecycleStatus = changes.lifecycleStatus;
    update.archivedAt = changes.lifecycleStatus === "archived" ? now : null;
  }
  if (changes.folderId !== undefined) update.folderId = changes.folderId;
  if (changes.linkUrl !== undefined) {
    // An address belongs to a link card. On a card that holds a file it would
    // make the card both, and every screen would have to pick one.
    if (!video.link) throw conflict(ERROR_CODES.CONFLICT, "Nội dung này không phải là link");
    update.link = { url: changes.linkUrl };
  }

  const updated = await videos.findOneAndUpdate(
    { _id: video._id },
    { $set: update },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

  logger.info({
    action: "video.update",
    resourceId: idToString(video._id),
    userId: actorId,
    fields: Object.keys(changes).join(","),
  });
  return updated;
}

/** Soft delete: the whole logical video, never a single version. */
export async function softDeleteVideo(video: VideoDocument, actorId: string): Promise<void> {
  const videos = await videosCollection();
  const now = new Date();
  await videos.updateOne(
    { _id: video._id },
    { $set: { lifecycleStatus: "deleted", deletedAt: now, updatedAt: now } },
  );
  logger.info({ action: "video.delete", resourceId: idToString(video._id), userId: actorId });
}

/** Hard delete, used by project cascade. Removes every version and its media. */
export async function purgeVideo(video: VideoDocument): Promise<void> {
  const [assets, comments, requests, resolutions, shareLinks] = await Promise.all([
    assetsCollection(),
    commentsCollection(),
    reviewRequestsCollection(),
    feedbackResolutionsCollection(),
    shareLinksCollection(),
  ]);

  const versions = await assets.find({ videoId: video._id }, { projection: { _id: 1 } }).toArray();

  await Promise.all([
    comments.deleteMany({ assetId: { $in: versions.map((v) => v._id) } }),
    requests.deleteMany({ videoId: video._id }),
    resolutions.deleteMany({ videoId: video._id }),
    shareLinks.deleteMany({ assetId: { $in: versions.map((v) => v._id) } }),
  ]);

  const storage = getMediaStorage();
  for (const version of versions) {
    try {
      await storage.deleteAssetDirectory({
        projectId: idToString(video.projectId),
        assetId: idToString(version._id),
      });
    } catch {
      // Left for reconcile:storage; the database is already consistent.
    }
  }

  await assets.deleteMany({ videoId: video._id });
  const videos = await videosCollection();
  await videos.deleteOne({ _id: video._id });
}

async function assertTagsBelongToProject(projectId: ObjectId, tagIds: ObjectId[]): Promise<void> {
  if (tagIds.length === 0) return;
  if (tagIds.length > MAX_TAGS_PER_VIDEO) {
    throw validationFailed(`Một nội dung mang tối đa ${MAX_TAGS_PER_VIDEO} thẻ`);
  }

  const tags = await tagsCollection();
  const found = await tags.countDocuments({
    _id: { $in: tagIds },
    projectId,
    archivedAt: null,
  });
  if (found !== new Set(tagIds.map(idToString)).size) {
    throw validationFailed("Có thẻ không thuộc dự án này");
  }
}

/** Version DTO, including the workflow fields the review screen needs. */
export interface VersionDto extends AssetDto {
  videoId: string;
  versionNumber: number;
  changeSummary: string;
  workflowStatus: VideoVersionWorkflowStatus;
  workflowRevision: number;
  basedOnVersionId: string | null;
  isCurrent: boolean;
  isApproved: boolean;
  /** For a client: this is the version they are shown, and the team is revising it (D148). */
  isBeingRevised: boolean;
  /** When it entered internal review, which is what the clock counts from. */
  internalSubmittedAt: string | null;
  /**
   * When that review reads as late. Computed from the same rule the server
   * uses, so the screen counts down to it rather than working one out.
   */
  internalDueAt: string | null;
  internalApprovedAt: string | null;
  clientSubmittedAt: string | null;
}

/** The version a client is shown as the video's own, when the reader is one. */
export interface ClientViewRef {
  versionId: ObjectId;
  isBeingRevised: boolean;
}

export function serializeVersion(
  version: AssetVersionDocument,
  video: VideoDocument,
  extra: { uploadedByName?: string | null; clientView?: ClientViewRef | null } = {},
): VersionDto {
  // Current, for a client, is the version they are shown; the newest may be
  // one they cannot see (D148).
  const isCurrent = extra.clientView
    ? extra.clientView.versionId.equals(version._id)
    : (video.currentAssetId?.equals(version._id) ?? false);
  return {
    ...serializeAsset(version, extra),
    videoId: idToString(version.videoId),
    versionNumber: version.versionNumber,
    changeSummary: version.changeSummary,
    workflowStatus: version.workflowStatus,
    workflowRevision: version.workflowRevision,
    basedOnVersionId: version.basedOnAssetId ? idToString(version.basedOnAssetId) : null,
    isCurrent,
    isApproved: video.approvedAssetId?.equals(version._id) ?? false,
    isBeingRevised: isCurrent && (extra.clientView?.isBeingRevised ?? false),
    internalSubmittedAt: version.internalSubmittedAt?.toISOString() ?? null,
    internalDueAt: internalDueAtOf(version)?.toISOString() ?? null,
    internalApprovedAt: version.internalApprovedAt?.toISOString() ?? null,
    clientSubmittedAt: version.clientSubmittedAt?.toISOString() ?? null,
  };
}
