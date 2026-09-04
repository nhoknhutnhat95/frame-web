import "server-only";
import { env } from "@/lib/env";
import { AppError, ERROR_CODES } from "@/lib/errors";
import { parseFrameRate } from "@/lib/timecode";
import { runCommand } from "@/server/video/run-command";
import type { MediaKind } from "@/lib/media-kind";

/**
 * ffprobe metadata extraction.
 *
 * Arguments are always passed as an array to execFile, never interpolated into
 * a shell string, so a filename can never become a command.
 */

const PROBE_TIMEOUT_MS = 30_000;

export interface MediaMetadata {
  durationMs: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  isVariableFrameRate: boolean;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
  formatName: string | null;
}

/** The old name, kept because the rendition worker only ever sees video. */
export type VideoMetadata = MediaMetadata;

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  /** Where an older ffmpeg wrote the rotation; newer ones only fill the side data. */
  tags?: { rotate?: string };
  side_data_list?: Array<{ side_data_type?: string; rotation?: number }>;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; format_name?: string };
}

function toMs(seconds: string | undefined): number | null {
  if (!seconds) return null;
  const value = Number(seconds);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 1000) : null;
}

/**
 * The size of the picture as it is shown, not as it is stored.
 *
 * A phone held upright records a landscape frame and writes a display matrix
 * telling players to turn it. Every player does; ffprobe's `width` and
 * `height` still describe the frame as stored. Taken as they came, a portrait
 * clip was a 1920×1080 asset: the review overlay letterboxed it sideways and
 * stored every drawing against the wrong rectangle, the rendition ladder was
 * planned from the wrong height, and the resolution field read landscape. A
 * quarter turn either way swaps the two sides; a half turn changes nothing.
 */
function displayedSize(stream: FfprobeStream): { width: number | null; height: number | null } {
  const width = typeof stream.width === "number" ? stream.width : null;
  const height = typeof stream.height === "number" ? stream.height : null;

  const fromSideData = stream.side_data_list?.find(
    (entry) => typeof entry.rotation === "number",
  )?.rotation;
  const fromTag = stream.tags?.rotate == null ? null : Number(stream.tags.rotate);
  const rotation = fromSideData ?? (Number.isFinite(fromTag) ? fromTag : null);

  const quarterTurn = rotation != null && Math.abs(Math.round(rotation)) % 180 === 90;
  return quarterTurn ? { width: height, height: width } : { width, height };
}

/**
 * The pixel size of an image on disk.
 *
 * Used for the storyboard sheet, where the cell size has to be exact: ffmpeg
 * rounds a scaled height to an even number, so measuring beats predicting.
 * Returns null rather than throwing — a missing measurement costs a
 * storyboard, not an upload.
 */
export async function probeImageSize(
  absolutePath: string,
): Promise<{ width: number; height: number } | null> {
  try {
    const { stdout } = await runCommand(
      env().FFPROBE_PATH,
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height",
        "-of",
        "csv=p=0",
        absolutePath,
      ],
      { timeoutMs: PROBE_TIMEOUT_MS },
    );

    const [width, height] = stdout.trim().split(",").map(Number);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return null;
    }
    return { width, height };
  } catch {
    return null;
  }
}

/** One ffprobe call, shared by every kind. */
async function runProbe(absolutePath: string): Promise<FfprobeOutput> {
  let stdout: string;
  try {
    const result = await runCommand(
      env().FFPROBE_PATH,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", absolutePath],
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
    stdout = result.stdout;
  } catch {
    throw new AppError(
      ERROR_CODES.MEDIA_PROBE_FAILED,
      "Không đọc được tệp này như một tệp media",
      422,
    );
  }

  try {
    return JSON.parse(stdout) as FfprobeOutput;
  } catch {
    throw new AppError(
      ERROR_CODES.MEDIA_PROBE_FAILED,
      "Không đọc được thông tin của tệp media",
      422,
    );
  }
}

export async function probeVideo(absolutePath: string): Promise<MediaMetadata> {
  const parsed = await runProbe(absolutePath);
  const streams = parsed.streams ?? [];
  const video = streams.find((stream) => stream.codec_type === "video");
  const audio = streams.find((stream) => stream.codec_type === "audio");

  if (!video) {
    throw new AppError(ERROR_CODES.MEDIA_PROBE_FAILED, "Tệp này không có luồng hình", 422);
  }

  const averageFps = parseFrameRate(video.avg_frame_rate);
  const realFps = parseFrameRate(video.r_frame_rate);

  // ffprobe reports r_frame_rate as the container's base rate; a meaningful gap
  // from the average means the source is variable frame rate.
  const isVariableFrameRate =
    averageFps != null && realFps != null && Math.abs(averageFps - realFps) > 0.05;

  const displayed = displayedSize(video);

  return {
    durationMs: toMs(parsed.format?.duration) ?? toMs(video.duration),
    width: displayed.width,
    height: displayed.height,
    fps: averageFps ?? realFps,
    isVariableFrameRate,
    videoCodec: video.codec_name?.toLowerCase() ?? null,
    audioCodec: audio?.codec_name?.toLowerCase() ?? null,
    hasAudio: Boolean(audio),
    formatName: parsed.format?.format_name?.toLowerCase() ?? null,
  };
}

/**
 * Metadata for anything we accept, read according to what it is.
 *
 * ffprobe describes a still image as a one-frame video stream, and reports a
 * duration for some of them — a JPEG comes back as `mjpeg 800x600` lasting
 * 0.04 seconds. Taken at face value that gives a photograph a timeline forty
 * milliseconds long and a codec no browser lists as playable, so the reading
 * has to be told what it is looking at rather than inferring it.
 */
export async function probeMedia(absolutePath: string, kind: MediaKind): Promise<MediaMetadata> {
  if (kind === "video") return probeVideo(absolutePath);

  const parsed = await runProbe(absolutePath);
  const streams = parsed.streams ?? [];
  const audio = streams.find((stream) => stream.codec_type === "audio");

  if (kind === "audio") {
    if (!audio) {
      throw new AppError(ERROR_CODES.MEDIA_PROBE_FAILED, "Tệp này không có rãnh tiếng", 422);
    }
    return {
      durationMs: toMs(parsed.format?.duration) ?? toMs(audio.duration),
      // Sound has no picture. Leaving these null is what stops the review
      // screen offering zoom, guides and annotations for something to draw on.
      width: null,
      height: null,
      fps: null,
      isVariableFrameRate: false,
      videoCodec: null,
      audioCodec: audio.codec_name?.toLowerCase() ?? null,
      hasAudio: true,
      formatName: parsed.format?.format_name?.toLowerCase() ?? null,
    };
  }

  // An image. ffprobe calls its single frame a video stream, which is where
  // the width and height come from; everything about time is discarded.
  const picture = streams.find((stream) => stream.codec_type === "video");
  if (!picture || typeof picture.width !== "number" || typeof picture.height !== "number") {
    throw new AppError(
      ERROR_CODES.MEDIA_PROBE_FAILED,
      "Không đọc được tệp này như một hình ảnh",
      422,
    );
  }

  return {
    durationMs: null,
    width: picture.width,
    height: picture.height,
    fps: null,
    isVariableFrameRate: false,
    videoCodec: picture.codec_name?.toLowerCase() ?? null,
    audioCodec: null,
    hasAudio: false,
    formatName: parsed.format?.format_name?.toLowerCase() ?? null,
  };
}
