/** Shared, client-safe constants. Must not import server-only modules. */

import { ACCEPTED_EXTENSIONS, MEDIA_FORMATS, type MediaExtension } from "@/lib/media-kind";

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
  { name: "hồng sen", value: "#ff3ea5" },
  { name: "vàng", value: "#ffd23f" },
  { name: "xanh lá", value: "#34d399" },
  { name: "cam", value: "#ff7a1a" },
  { name: "trắng", value: "#ffffff" },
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

/**
 * Formats, as the storage layer sees them.
 *
 * These are aliases now: the table itself lives in `media-kind`, which is the
 * one place a format is declared alongside what kind of thing it is. The old
 * names stay because the path guard reads them, and renaming the last check
 * standing between an upload and an arbitrary filename earns nothing.
 */
export const ALLOWED_EXTENSIONS: readonly MediaExtension[] = ACCEPTED_EXTENSIONS;
export type AllowedExtension = MediaExtension;

export const MIME_TO_EXTENSION: Record<string, MediaExtension> = Object.fromEntries(
  Object.entries(MEDIA_FORMATS).map(([mime, format]) => [mime, format.extension]),
);

/**
 * Codecs a browser plays as they are. An upload in one of these is playable
 * from its original the moment it arrives.
 */
export const SUPPORTED_VIDEO_CODECS = ["h264", "avc1", "vp8", "vp9", "av1", "av01"] as const;

/**
 * Codecs accepted because the transcode worker can read them, even though no
 * browser will.
 *
 * HEVC is what every iPhone records by default. The original is kept exactly
 * as uploaded, the worker makes H.264 copies from it, and those are what gets
 * played — so the only cost of arriving in this list rather than the one above
 * is a wait of about a minute per twenty minutes of footage before the first
 * play. Refusing these, which is what happened before the worker existed,
 * sent every client who filmed on a phone away to re-export.
 *
 * Both HEVC spellings, because ffprobe says `hevc` and some tooling says
 * `h265`. MPEG-4 Part 2 is what an older phone or camera wrote into an `.mp4`.
 * ProRes is here for the codec's sake and is not reachable yet: it arrives in
 * `.mov`, which the upload gate does not accept — see D120.
 */
export const TRANSCODABLE_VIDEO_CODECS = ["hevc", "h265", "prores", "mpeg4"] as const;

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
  "Safari chỉ phát được AV1 trên máy Mac hoặc iPhone có hỗ trợ phần cứng. Người duyệt dùng Mac M1, M2 hay Intel sẽ không xem được.";
/**
 * Audio codecs accepted *inside a video container*.
 *
 * Narrower than what a standalone audio file may use, because the container
 * decides as much as the codec does: a browser plays PCM happily from a WAV
 * and not at all from an MP4.
 */
export const SUPPORTED_AUDIO_CODECS = ["aac", "opus", "vorbis", "mp3"] as const;

/** Codecs accepted when the upload is an audio file in its own right. */
export const SUPPORTED_STANDALONE_AUDIO_CODECS = [
  "aac",
  "opus",
  "vorbis",
  "mp3",
  "flac",
  // Covers pcm_s16le, pcm_s24le and the rest of the uncompressed WAV family.
  "pcm",
] as const;

export const UPLOAD_MAX_CONCURRENT_CHUNKS = 3;
export const UPLOAD_MAX_RETRIES = 3;

export const LIST_PAGE_SIZE = 32;
export const SEARCH_GROUP_LIMIT = 10;

/**
 * How a board of assets is ordered until somebody asks for something else.
 *
 * A board is scanned by name: somebody who wants one particular asset reads
 * down it looking for that name. "Recently updated" reorders itself under them
 * while they do — every upload, comment and decision moves a card to the front
 * — so the one they were reaching for has already left the place they saw it.
 * Alphabetical holds still, and it is the same on every screen and in the API,
 * which is why it is declared here rather than at each of them.
 */
export const DEFAULT_ASSET_SORT = "name-asc";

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
  violet: "Tím",
  blue: "Xanh dương",
  emerald: "Xanh lục",
  amber: "Hổ phách",
  rose: "Hồng",
  cyan: "Xanh lơ",
  slate: "Xám",
};

/**
 * Project role names and what each one may do, in one place.
 *
 * The members screen and the invitation page both describe roles to people who
 * are deciding something, so a label that drifted between them would be worse
 * than no label at all.
 */
export const PROJECT_ROLE_LABELS = {
  project_admin: "Quản trị dự án",
  content_creator: "Người sản xuất",
  internal_reviewer: "Người duyệt nội bộ",
  client_reviewer: "Khách duyệt",
  viewer: "Người xem",
} as const;

export const PROJECT_ROLE_DESCRIPTIONS = {
  project_admin: "Quản lý thành viên, thẻ và thiết lập, và có thể can thiệp vào quy trình duyệt.",
  content_creator: "Tạo nội dung, tải phiên bản lên và gửi đi duyệt.",
  internal_reviewer: "Duyệt nội bộ trước khi bất cứ thứ gì tới tay khách.",
  client_reviewer: "Chỉ thấy những gì đã qua duyệt nội bộ. Không thấy bản nháp hay ghi chú nội bộ.",
  viewer: "Chỉ xem nội dung nội bộ, không sửa được gì.",
} as const;
