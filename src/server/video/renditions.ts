import "server-only";
import { stat } from "node:fs/promises";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { runCommand } from "@/server/video/run-command";
import { probeVideo } from "@/server/video/metadata";

/**
 * Smaller copies of a video, for people who cannot stream the original.
 *
 * Transcoding takes about a minute per twenty minutes of 1080p on one core, so
 * it never runs inside an upload — a worker picks the asset up afterwards and
 * the versions appear when they are ready. Until then the original is the only
 * thing to play, which is exactly what happened before this existed.
 *
 * Every rendition is H.264 in MP4 whatever the source was. That is the point as
 * much as the smaller size is: an AV1 master plays in Chrome and Firefox but
 * not on a Mac without hardware support, and a reviewer should not have to care
 * what it was mastered in.
 */

/** Heights worth making, largest first. Nothing is ever upscaled. */
export const LADDER = [1080, 720, 480] as const;

export type RenditionHeight = (typeof LADDER)[number];

export interface RenditionPlan {
  height: RenditionHeight;
  /** Quality for the video encoder; smaller frames tolerate more compression. */
  crf: number;
  audioBitrate: string;
}

const SETTINGS: Record<RenditionHeight, Omit<RenditionPlan, "height">> = {
  1080: { crf: 24, audioBitrate: "160k" },
  720: { crf: 26, audioBitrate: "128k" },
  480: { crf: 28, audioBitrate: "96k" },
};

/**
 * Which copies to make of a source this tall.
 *
 * Strictly smaller than the source, always: a rendition at or above the source
 * height is either an upscale, which invents detail, or a re-encode of the same
 * frame that costs time and quality to produce something no better than what is
 * already there.
 */
export function planRenditions(sourceHeight: number | null): RenditionPlan[] {
  if (!sourceHeight || !Number.isFinite(sourceHeight) || sourceHeight <= 0) return [];
  return LADDER.filter((height) => height < sourceHeight).map((height) => ({
    height,
    ...SETTINGS[height],
  }));
}

export interface GeneratedRendition {
  height: number;
  width: number;
  byteSize: number;
}

export interface GenerateRenditionsInput {
  sourcePath: string;
  /** Where each rendition is written, keyed by height. */
  outputPathFor: (height: number) => string;
  sourceHeight: number | null;
  /** Seconds before the whole run is abandoned. */
  timeoutMs?: number;
}

/**
 * Encodes every planned rendition in one pass.
 *
 * One decode feeding several scalers, rather than one ffmpeg run per height:
 * decoding is the expensive half, and AV1 especially so. Measured on a
 * twenty-three minute 1080p AV1 master, two renditions in one pass cost barely
 * more than one on its own.
 */
export async function generateRenditions(
  input: GenerateRenditionsInput,
): Promise<GeneratedRendition[]> {
  const plans = planRenditions(input.sourceHeight);
  if (plans.length === 0) return [];

  // [0:v]split=N[a][b];[a]scale=-2:720[v720];[b]scale=-2:480[v480]
  const labels = plans.map((plan) => `v${plan.height}`);
  const splitOutputs = plans.map((_, index) => `[s${index}]`).join("");
  const filter = [
    `[0:v]split=${plans.length}${splitOutputs}`,
    ...plans.map((plan, index) => `[s${index}]scale=-2:${plan.height}[${labels[index]}]`),
  ].join(";");

  const args = ["-y", "-i", input.sourcePath, "-filter_complex", filter];
  for (const [index, plan] of plans.entries()) {
    args.push(
      "-map",
      `[${labels[index]}]`,
      // Optional: a video with no audio track must not fail the whole run.
      "-map",
      "0:a?",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      String(plan.crf),
      // Every player can seek these, and the browser can start on the first one.
      "-movflags",
      "+faststart",
      "-c:a",
      "aac",
      "-b:a",
      plan.audioBitrate,
      input.outputPathFor(plan.height),
    );
  }

  try {
    await runCommand(env().FFMPEG_PATH, args, {
      timeoutMs: input.timeoutMs ?? 30 * 60_000,
    });
  } catch (error) {
    logger.warn({
      action: "rendition.generate",
      resultCode: "FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
    return [];
  }

  // Measured from what was written, not from the plan: the scaler rounds a
  // width to an even number, and a run can produce fewer files than asked.
  const produced: GeneratedRendition[] = [];
  for (const plan of plans) {
    const path = input.outputPathFor(plan.height);
    try {
      const [probed, stats] = await Promise.all([probeVideo(path), stat(path)]);
      if (probed.width && probed.height) {
        produced.push({ height: probed.height, width: probed.width, byteSize: stats.size });
      }
    } catch {
      // One height failing costs that height, not the others.
    }
  }

  return produced;
}
