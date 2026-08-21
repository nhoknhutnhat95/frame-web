import "server-only";
import { env } from "@/lib/env";
import { AppError, ERROR_CODES } from "@/lib/errors";
import { parseFrameRate } from "@/lib/timecode";
import { runCommand } from "@/server/video/run-command";

/**
 * ffprobe metadata extraction.
 *
 * Arguments are always passed as an array to execFile, never interpolated into
 * a shell string, so a filename can never become a command.
 */

const PROBE_TIMEOUT_MS = 30_000;

export interface VideoMetadata {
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

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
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

export async function probeVideo(absolutePath: string): Promise<VideoMetadata> {
  let stdout: string;
  try {
    const result = await runCommand(
      env().FFPROBE_PATH,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", absolutePath],
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
    stdout = result.stdout;
  } catch {
    throw new AppError(ERROR_CODES.MEDIA_PROBE_FAILED, "Could not read this file as a video", 422);
  }

  let parsed: FfprobeOutput;
  try {
    parsed = JSON.parse(stdout) as FfprobeOutput;
  } catch {
    throw new AppError(ERROR_CODES.MEDIA_PROBE_FAILED, "Could not read video metadata", 422);
  }

  const streams = parsed.streams ?? [];
  const video = streams.find((stream) => stream.codec_type === "video");
  const audio = streams.find((stream) => stream.codec_type === "audio");

  if (!video) {
    throw new AppError(
      ERROR_CODES.MEDIA_PROBE_FAILED,
      "This file does not contain a video stream",
      422,
    );
  }

  const averageFps = parseFrameRate(video.avg_frame_rate);
  const realFps = parseFrameRate(video.r_frame_rate);

  // ffprobe reports r_frame_rate as the container's base rate; a meaningful gap
  // from the average means the source is variable frame rate.
  const isVariableFrameRate =
    averageFps != null && realFps != null && Math.abs(averageFps - realFps) > 0.05;

  return {
    durationMs: toMs(parsed.format?.duration) ?? toMs(video.duration),
    width: typeof video.width === "number" ? video.width : null,
    height: typeof video.height === "number" ? video.height : null,
    fps: averageFps ?? realFps,
    isVariableFrameRate,
    videoCodec: video.codec_name?.toLowerCase() ?? null,
    audioCodec: audio?.codec_name?.toLowerCase() ?? null,
    hasAudio: Boolean(audio),
    formatName: parsed.format?.format_name?.toLowerCase() ?? null,
  };
}
