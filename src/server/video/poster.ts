import "server-only";
import { stat } from "node:fs/promises";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { runCommand } from "@/server/video/run-command";

/**
 * Poster generation with ffmpeg. Best-effort: a failure leaves the asset
 * without a poster rather than failing the whole upload.
 */

const POSTER_TIMEOUT_MS = 30_000;
const POSTER_MAX_WIDTH = 1280;

/**
 * Picks a frame far enough in to avoid a black lead-in, but still inside a
 * very short clip: 10% of the duration, clamped to between 0.5s and 3s.
 */
export function posterTimestampSeconds(durationMs: number | null): number {
  if (!durationMs || !Number.isFinite(durationMs) || durationMs <= 0) return 0;
  const durationSeconds = durationMs / 1000;
  if (durationSeconds <= 0.5) return 0;
  return Math.min(Math.max(durationSeconds * 0.1, 0.5), 3);
}

export interface GeneratePosterInput {
  sourcePath: string;
  outputPath: string;
  durationMs: number | null;
  /**
   * A frame somebody chose, in seconds. Without it the automatic guess is
   * used — the difference between "whatever avoided the black lead-in" and
   * "the shot they wanted on the card".
   */
  atSeconds?: number;
}

/**
 * Whether ffmpeg actually produced something.
 *
 * Exit code alone is not enough: asked to seek past the end of its input,
 * ffmpeg prints "Output file is empty, nothing was encoded" and still exits 0.
 * Believing it wrote a poster whose file does not exist is worse than having
 * no poster, because the card then points at nothing.
 */
async function wroteAFile(outputPath: string): Promise<boolean> {
  try {
    return (await stat(outputPath)).size > 0;
  } catch {
    return false;
  }
}

export async function generatePoster(input: GeneratePosterInput): Promise<boolean> {
  const timestamp =
    input.atSeconds != null && Number.isFinite(input.atSeconds) && input.atSeconds >= 0
      ? input.atSeconds
      : posterTimestampSeconds(input.durationMs);

  /**
   * Where to cut from, in order of preference. `null` means no `-ss` at all,
   * which is the only thing that works for a still image: a single frame has
   * nothing at or after time zero to seek to, so `-ss 0` skips past it and
   * writes an empty file.
   */
  const attempts: Array<number | null> =
    input.durationMs && input.durationMs > 0
      ? [...new Set([timestamp, 0]), null]
      : [null];

  for (const seek of attempts) {
    try {
      await runCommand(
        env().FFMPEG_PATH,
        [
          "-y",
          // Seeking before -i is the fast path; ffmpeg falls back internally
          // when the container has no usable index.
          ...(seek == null ? [] : ["-ss", seek.toFixed(3)]),
          "-i",
          input.sourcePath,
          "-frames:v",
          "1",
          "-vf",
          `scale='min(${POSTER_MAX_WIDTH},iw)':-2`,
          "-q:v",
          "4",
          "-f",
          "image2",
          input.outputPath,
        ],
        { timeoutMs: POSTER_TIMEOUT_MS },
      );
      if (await wroteAFile(input.outputPath)) return true;
    } catch {
      // Try the next seek position before giving up.
    }
  }

  logger.warn({ action: "poster.generate", resultCode: "FAILED" });
  return false;
}
