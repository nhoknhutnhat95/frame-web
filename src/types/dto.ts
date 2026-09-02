import type { MediaExtension, MediaKind } from "@/lib/media-kind";
import type { Annotation } from "@/schemas/annotation";
import type { ProjectAccent, TimeFormat } from "@/lib/constants";
import type { WorkflowStatusDto } from "./workflow-dto";

/**
 * Wire types shared by the server and the browser.
 *
 * Only serialisable data appears here: ObjectIds become strings, Dates become
 * ISO 8601 strings, and internal fields (storageKey, tokenHash, filesystem
 * paths) are deliberately absent.
 */

export interface ProjectDto {
  id: string;
  name: string;
  description: string;
  status: "active" | "archived";
  accent: ProjectAccent;
  assetCount: number;
  /**
   * What the viewer may do to this project. Per project, because a project is
   * the top of the tree and no wider role can answer for all of them.
   */
  canEdit: boolean;
  canDelete: boolean;
  coverPosterUrl: string | null;
  /** Reviewers a new video inherits when the upload form leaves them blank. */
  defaultInternalReviewerIds: string[];
  defaultClientReviewerIds: string[];
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export type AssetStatusDto =
  "uploading" | "assembling" | "processing" | "ready" | "error" | "deleted";

export interface RenditionDto {
  height: number;
  width: number;
  byteSize: number;
  /** The stream URL for this height. */
  url: string;
}

/** A script, as the reader sees it: ordered blocks of plain text. */
export interface ScriptBlockDto {
  type: "h1" | "h2" | "h3" | "p" | "li";
  text: string;
}

/** Where in a script a comment was left. */
export interface TextAnchorDto {
  blockIndex: number;
  start: number;
  end: number;
  /** What was highlighted, kept so the comment still reads on a later version. */
  quote: string;
}

/** One wide image of an audio waveform, stretched across the timeline. */
export interface WaveformDto {
  url: string;
  width: number;
  height: number;
}

export interface StoryboardDto {
  url: string;
  columns: number;
  rows: number;
  /** Cells actually holding a frame; anything past this is blank. */
  count: number;
  /** Time between one tile and the next. */
  intervalMs: number;
  tileWidth: number;
  tileHeight: number;
}

export interface AssetDto {
  id: string;
  projectId: string;
  displayName: string;
  originalName: string;
  extension: MediaExtension;
  mimeType: string;
  /** Video, audio or an image. Everything the screen shows follows from this. */
  kind: MediaKind;
  byteSize: number;
  sha256: string | null;

  status: AssetStatusDto;
  errorCode: string | null;
  errorMessage: string | null;

  durationMs: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  isVariableFrameRate: boolean | null;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean | null;
  /**
   * Whether the master itself plays in a browser. False for HEVC and the like:
   * the player then never offers "Gốc" and waits for a rendition before it
   * mounts a video element at all.
   */
  originalPlayable: boolean;

  posterUrl: string | null;
  streamUrl: string | null;
  /**
   * Frames for the scrubber, as one sprite sheet plus the geometry to index
   * into it. Null for anything processed before storyboards existed, or where
   * generation failed; the timeline then shows the timecode alone.
   */
  storyboard: StoryboardDto | null;
  /** Only ever set for audio; null for anything with a picture of its own. */
  waveform: WaveformDto | null;
  /** The script version this was made from, when there is one. */
  scriptAssetId: string | null;
  /**
   * Smaller copies to play instead of the master, largest first. Empty until a
   * worker has made them, and for a source too small to be worth shrinking.
   */
  renditions: RenditionDto[];
  /** Where the encode has got to, so the player can say it is still working. */
  renditionStatus: "pending" | "running" | "done" | "error";
  /** When it entered the queue, which is not when it was uploaded. */
  renditionQueuedAt: string | null;

  uploadedBy: string;
  uploadedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CommentAuthorDto {
  type: "user" | "guest";
  id: string | null;
  name: string;
}

export interface CommentDto {
  id: string;
  assetId: string;
  author: CommentAuthorDto;
  body: string;
  timeMs: number;
  /** Set when the comment was left on a stretch of a script. */
  textAnchor: TextAnchorDto | null;
  audience: "internal" | "client" | "public";
  status: "open" | "resolved";
  annotation: Annotation | null;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
  resolvedAt: string | null;
  canEdit: boolean;
  canDelete: boolean;
  canResolve: boolean;
}

export interface ShareLinkDto {
  id: string;
  assetId: string;
  permission: "view" | "comment";
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  isActive: boolean;
}

/** The raw token and its URL are returned exactly once, at creation time. */
export interface CreatedShareLinkDto extends ShareLinkDto {
  token: string;
  url: string;
}

export interface SearchResultsDto {
  projects: Array<{
    id: string;
    name: string;
    description: string;
    accent: ProjectAccent;
  }>;
  assets: Array<{
    id: string;
    projectId: string;
    /** The project it lives in, named. A title alone says nothing about where. */
    projectName: string;
    displayName: string;
    /** What it is, so a row can be read without opening it. */
    kind: MediaKind;
    /** Where it stands in review; null for a card whose version has no status. */
    workflowStatus: WorkflowStatusDto | null;
    posterUrl: string | null;
    durationMs: number | null;
  }>;
}

export interface PaginatedDto<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ViewerPreferences {
  timeFormat: TimeFormat;
}

/** Minimal asset shape used by the review page prev/next navigation. */
export interface AssetNavigationItem {
  id: string;
  displayName: string;
}
