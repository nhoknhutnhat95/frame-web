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
 * The one codec played as it arrives, and only from an MP4 (see
 * `checkCompatibility`).
 *
 * H.264 is what every browser and every phone decodes. A review tool has no
 * say in which device a reviewer brings, so "plays as it is" has to mean
 * "plays on all of them" — D138.
 */
export const SUPPORTED_VIDEO_CODECS = ["h264", "avc1"] as const;

/**
 * Codecs accepted because the transcode worker can read them, and played from
 * the H.264 copy it makes rather than from the original.
 *
 * HEVC is what every iPhone records by default, and most browsers do not play
 * it. AV1, VP9 and VP8 play in Chrome, Firefox and Edge but not everywhere: an
 * AV1 master will not start on an M1 or M2 Mac or an iPhone before the 15 Pro,
 * which is the phone somebody is reviewing on. So none of them is streamed as
 * uploaded. The original is kept, the worker makes the copy, and that is what
 * plays — at the cost of a wait before the first play, about a fifth of the
 * video's length for 1080p60 AV1 on a desktop CPU and longer on a small server.
 * Refusing these, which is what happened to HEVC before the worker existed,
 * sent every client who filmed on a phone away to re-export.
 *
 * Both HEVC spellings, because ffprobe says `hevc` and some tooling says
 * `h265`, and both AV1 ones for the same reason. MPEG-4 Part 2 is what an older
 * phone or camera wrote into an `.mp4`. ProRes is what an editor exports, in a
 * `.mov`, which is copied whatever it holds.
 */
export const TRANSCODABLE_VIDEO_CODECS = [
  "hevc",
  "h265",
  "av1",
  "av01",
  "vp9",
  "vp8",
  "prores",
  "mpeg4",
] as const;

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
  project_admin:
    "Quản lý thành viên, thẻ và thiết lập. Duyệt được ở cả hai vòng — kể cả thay khách — và can thiệp được vào quy trình duyệt.",
  content_creator: "Tạo nội dung và tải phiên bản lên — tải lên xong là gửi đi duyệt.",
  internal_reviewer: "Duyệt nội bộ trước khi bất cứ thứ gì tới tay khách.",
  client_reviewer: "Chỉ thấy những gì đã qua duyệt nội bộ. Không thấy bản nháp hay ghi chú nội bộ.",
  viewer: "Chỉ xem nội dung nội bộ, không sửa được gì.",
} as const;
