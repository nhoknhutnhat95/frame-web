import "server-only";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { runCommand } from "@/server/video/run-command";
import { probeImageSize } from "@/server/video/metadata";

/**
 * The strip of frames a scrubber shows while you drag along the timeline.
 *
 * One sprite sheet rather than a file per frame: scrubbing asks for a new
 * picture every few pixels, and a request each would be unusable. The whole
 * strip arrives once and every frame after that is a background offset.
 *
 * Best-effort, like the poster. A failure leaves the version without a
 * storyboard, and the timeline falls back to the timecode alone.
 */

const STORYBOARD_TIMEOUT_MS = 120_000;
/** Enough to scrub by, small enough to stay a few hundred kilobytes. */
export const MAX_STORYBOARD_TILES = 100;
export const STORYBOARD_TILE_WIDTH = 160;
export const STORYBOARD_COLUMNS = 10;
/** Finer than this and a short clip produces near-identical frames. */
const MIN_INTERVAL_MS = 500;

/**
 * Above this, every frame is decoded to find the ones we want, which costs
 * roughly a second per two minutes of video. Beyond it that is too slow to sit
 * inside an upload, and the file is long enough that its keyframes are dense
 * enough to sample instead.
 */
const FULL_DECODE_LIMIT_MS = 180_000;

export interface StoryboardSpec {
  columns: number;
  rows: number;
  /** How many cells actually hold a frame; later cells are blank. */
  count: number;
  /** Time between one tile and the next. */
  intervalMs: number;
}

/** How many frames to take, and how far apart, for a clip of this length. */
export function planStoryboard(durationMs: number | null): StoryboardSpec | null {
  if (!durationMs || !Number.isFinite(durationMs) || durationMs <= 0) return null;

  const intervalMs = Math.max(durationMs / MAX_STORYBOARD_TILES, MIN_INTERVAL_MS);
  const count = Math.min(MAX_STORYBOARD_TILES, Math.max(1, Math.ceil(durationMs / intervalMs)));
  const columns = Math.min(STORYBOARD_COLUMNS, count);

  return {
    columns,
    rows: Math.ceil(count / columns),
    count,
    intervalMs,
  };
}

export interface GenerateStoryboardInput {
  sourcePath: string;
  outputPath: string;
  durationMs: number | null;
}

export interface GeneratedStoryboard extends StoryboardSpec {
  tileWidth: number;
  tileHeight: number;
}

export async function generateStoryboard(
  input: GenerateStoryboardInput,
): Promise<GeneratedStoryboard | null> {
  const plan = planStoryboard(input.durationMs);
  if (!plan) return null;

  // Sampling keyframes only is thirty-odd times faster, but a short clip may
  // have exactly one of them — every tile would then be the same picture. Short
  // enough to decode in full is short enough that decoding in full is cheap.
  const keyframesOnly = (input.durationMs ?? 0) > FULL_DECODE_LIMIT_MS;
  const fps = 1000 / plan.intervalMs;

  try {
    await runCommand(
      env().FFMPEG_PATH,
      [
        "-y",
        ...(keyframesOnly ? ["-skip_frame", "nokey"] : []),
        // Audio and subtitles are decoded for nothing here.
        "-an",
        "-sn",
        "-i",
        input.sourcePath,
        "-vf",
        `fps=${fps.toFixed(6)},scale=${STORYBOARD_TILE_WIDTH}:-2,tile=${plan.columns}x${plan.rows}`,
        // One sheet. Anything past the grid would start a second image.
        "-frames:v",
        "1",
        "-q:v",
        "5",
        "-f",
        "image2",
        input.outputPath,
      ],
      { timeoutMs: STORYBOARD_TIMEOUT_MS },
    );
  } catch {
    logger.warn({ action: "storyboard.generate", resultCode: "FAILED" });
    return null;
  }

  // Measured rather than predicted: ffmpeg rounds a scaled height to an even
  // number, and the client needs the exact cell size to offset by.
  const size = await probeImageSize(input.outputPath);
  if (!size) {
    logger.warn({ action: "storyboard.generate", resultCode: "UNMEASURABLE" });
    return null;
  }

  return {
    ...plan,
    tileWidth: Math.round(size.width / plan.columns),
    tileHeight: Math.round(size.height / plan.rows),
  };
}
