import "server-only";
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

export async function generatePoster(input: GeneratePosterInput): Promise<boolean> {
  const timestamp =
    input.atSeconds != null && Number.isFinite(input.atSeconds) && input.atSeconds >= 0
      ? input.atSeconds
      : posterTimestampSeconds(input.durationMs);

  const attempts = [timestamp, 0].filter((value, index, all) => all.indexOf(value) === index);

  for (const seek of attempts) {
    try {
      await runCommand(
        env().FFMPEG_PATH,
        [
          "-y",
          // Seeking before -i is the fast path; ffmpeg falls back internally
          // when the container has no usable index.
          "-ss",
          seek.toFixed(3),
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
      return true;
    } catch {
      // Try the next seek position before giving up.
    }
  }

  logger.warn({ action: "poster.generate", resultCode: "FAILED" });
  return false;
}
