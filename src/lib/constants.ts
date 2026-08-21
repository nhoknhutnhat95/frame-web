/** Shared, client-safe constants. Must not import server-only modules. */

export const APP_NAME = "Frame Review";

/** Project cover accents. Validated server-side; maps to `.accent-*` utilities. */
export const PROJECT_ACCENTS = [
  "violet",
  "blue",
  "emerald",
  "amber",
  "rose",
  "cyan",
  "slate",
] as const;
export type ProjectAccent = (typeof PROJECT_ACCENTS)[number];
export const DEFAULT_PROJECT_ACCENT: ProjectAccent = "violet";

/** Annotation stroke colours. Server rejects anything outside this palette. */
export const ANNOTATION_COLORS = [
  { name: "magenta", value: "#ff3ea5" },
  { name: "yellow", value: "#ffd23f" },
  { name: "green", value: "#34d399" },
  { name: "orange", value: "#ff7a1a" },
  { name: "white", value: "#ffffff" },
] as const;
export const ANNOTATION_COLOR_VALUES = ANNOTATION_COLORS.map((color) => color.value);
export const DEFAULT_ANNOTATION_COLOR = "#ff3ea5";

export const ANNOTATION_LIMITS = {
  maxShapes: 200,
  maxTotalPoints: 5000,
  minStrokeWidth: 1,
  maxStrokeWidth: 20,
  defaultStrokeWidth: 3,
} as const;

export const COMMENT_MAX_LENGTH = 5000;
export const PROJECT_NAME_MAX_LENGTH = 80;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 500;
export const GUEST_NAME_MAX_LENGTH = 60;

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

export const TIME_FORMATS = ["frames", "standard", "timecode"] as const;
export type TimeFormat = (typeof TIME_FORMATS)[number];

/** Fallback when ffprobe could not determine a frame rate. */
export const FALLBACK_FPS = 30;

export const ALLOWED_EXTENSIONS = ["mp4", "webm"] as const;
export type AllowedExtension = (typeof ALLOWED_EXTENSIONS)[number];

export const MIME_TO_EXTENSION: Record<string, AllowedExtension> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
};

/**
 * Codecs accepted on upload. Nothing is transcoded, so this is exactly the set
 * of things a browser is expected to decode by itself.
 */
export const SUPPORTED_VIDEO_CODECS = ["h264", "avc1", "vp8", "vp9", "av1", "av01"] as const;

/**
 * Accepted, but not by every viewer.
 *
 * Chrome, Firefox and Edge decode AV1 in software. Safari only decodes it where
 * the hardware can — an M3 Mac or an iPhone 15 Pro and newer — so a reviewer on
 * an M1, an M2 or an Intel Mac gets a player that will not start. Worth
 * uploading anyway with eyes open, which is why this is a warning and not a
 * refusal.
 */
export const RISKY_VIDEO_CODECS = ["av1", "av01"] as const;

export const RISKY_CODEC_WARNING =
  "Safari only plays AV1 on a Mac or iPhone with hardware support. Reviewers on an M1, M2 or Intel Mac will not be able to watch it.";
export const SUPPORTED_AUDIO_CODECS = ["aac", "opus", "vorbis", "mp3"] as const;

export const UPLOAD_MAX_CONCURRENT_CHUNKS = 3;
export const UPLOAD_MAX_RETRIES = 3;

export const LIST_PAGE_SIZE = 32;
export const SEARCH_GROUP_LIMIT = 10;

export const STORAGE_KEYS = {
  projectView: "frame-review:project-view",
  boardAppearance: "frame-review:board-appearance",
  timeFormat: "frame-review:time-format",
  guestName: "frame-review:guest-name",
  volume: "frame-review:volume",
} as const;

/** Static accent -> utility class map so Tailwind never sees a computed name. */
export const ACCENT_CLASS: Record<ProjectAccent, string> = {
  violet: "accent-violet",
  blue: "accent-blue",
  emerald: "accent-emerald",
  amber: "accent-amber",
  rose: "accent-rose",
  cyan: "accent-cyan",
  slate: "accent-slate",
};

export const ACCENT_LABEL: Record<ProjectAccent, string> = {
  violet: "Violet",
  blue: "Blue",
  emerald: "Emerald",
  amber: "Amber",
  rose: "Rose",
  cyan: "Cyan",
  slate: "Slate",
};

/**
 * Project role names and what each one may do, in one place.
 *
 * The members screen and the invitation page both describe roles to people who
 * are deciding something, so a label that drifted between them would be worse
 * than no label at all.
 */
export const PROJECT_ROLE_LABELS = {
  project_admin: "Project admin",
  content_creator: "Content creator",
  internal_reviewer: "Internal reviewer",
  client_reviewer: "Client reviewer",
  viewer: "Viewer",
} as const;

export const PROJECT_ROLE_DESCRIPTIONS = {
  project_admin: "Manages members, tags and settings, and can override the workflow.",
  content_creator: "Creates videos, uploads versions and submits them for review.",
  internal_reviewer: "Reviews internally before anything reaches the client.",
  client_reviewer: "Sees only what passed internal review. Cannot see drafts or internal notes.",
  viewer: "Read-only access to internal content.",
} as const;
