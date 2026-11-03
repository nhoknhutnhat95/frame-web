import "server-only";
import { stat } from "node:fs/promises";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { runCommand } from "@/server/video/run-command";
import { probeVideo } from "@/server/video/metadata";

/**
 * Smaller copies of a video, for people who cannot stream the original — and,
 * for a master not every player plays, the only copies there are.
 *
 * Transcoding takes minutes, and for a long 1080p60 AV1 master a fifth of its
 * own length on a desktop CPU, so it never runs inside an upload — a worker
 * picks the asset up afterwards and the versions appear when they are ready.
 * Until then an H.264 MP4 plays from its original, which is exactly what
 * happened before this existed. Anything else — HEVC, AV1, VP9, a WebM or a
 * QuickTime file — has nothing to play until then, and the screen says so.
 *
 * Every rendition is H.264 in MP4 whatever the source was. That is the point as
 * much as the smaller size is: an AV1 master plays in Chrome and Firefox but
 * not on an iPhone before the 15 Pro, and a reviewer should not have to care
 * what it was mastered in (D138).
 */

/** Heights worth making, largest first. Nothing is ever upscaled. */
export const LADDER = [1080, 720, 480] as const;

export type RenditionHeight = (typeof LADDER)[number];

export interface RenditionPlan {
  /** A ladder step, or the source's own height when nothing on the ladder fits. */
  height: number;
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
 * Strictly smaller than the source, always, when the source itself plays: a
 * rendition at or above the source height is either an upscale, which invents
 * detail, or a re-encode of the same frame that costs time and quality to
 * produce something no better than what is already there.
 *
 * When the source is not played as it is — HEVC, AV1, a WebM — that argument
 * inverts. A copy at the source's own height is not a pointless re-encode of a
 * playable frame; it is the only playable frame there will be. So the ladder is
 * allowed to reach the source height, and a source below every step gets one
 * copy at its own size, because a 360p phone clip still has to play somewhere.
 * Nothing is ever upscaled either way.
 *
 * With the lighter copies turned off none of the ladder applies: a master that
 * plays gets nothing, and one that does not gets exactly one copy, made by
 * `playableCopy`.
 */
export function planRenditions(
  sourceHeight: number | null,
  options: {
    originalPlayable?: boolean;
    /** Needed only with the lighter copies off, to tell portrait from landscape. */
    sourceWidth?: number | null;
    /** `LIGHTER_COPIES`; on unless said otherwise, which is the ladder below. */
    lighterCopies?: boolean;
  } = {},
): RenditionPlan[] {
  if (!sourceHeight || !Number.isFinite(sourceHeight) || sourceHeight <= 0) return [];
  const originalPlayable = options.originalPlayable ?? true;

  if (options.lighterCopies === false) {
    return originalPlayable ? [] : [playableCopy(sourceHeight, options.sourceWidth ?? null)];
  }

  const steps = LADDER.filter((height) =>
    originalPlayable ? height < sourceHeight : height <= sourceHeight,
  ).map((height) => ({ height, ...SETTINGS[height] }));

  if (steps.length === 0 && !originalPlayable) {
    // Below the whole ladder and unplayable as it is: one copy, at its own
    // size, compressed like the smallest step since it is no bigger than one.
    return [{ height: Math.round(sourceHeight), ...SETTINGS[480] }];
  }

  return steps;
}

/**
 * How large the one playable copy may be, measured on its short side.
 *
 * The ladder's top step, and what a review screen shows. Above it an encode
 * costs far more than a reviewer gains, which is the trade the switch that
 * reaches this code was turned off to avoid.
 */
export const PLAYABLE_COPY_MAX_SHORT_SIDE = 1080;

/**
 * The single copy made when the lighter copies are off: the master's own
 * picture in H.264, so that it plays at all.
 *
 * Its own size rather than a ladder step, because nothing is being made
 * smaller, only playable — except that the short side stops at 1080. The short
 * side, not the height: the ladder reads a portrait phone clip at 1080 × 1920 as
 * taller than 1080p and shrinks it to 608 × 1080, and a copy whose only job is
 * to play the original should not quietly lose half of it. Rounded down to even,
 * because x264 will not encode 4:2:0 at an odd height, and down so that it never
 * ends up a pixel taller than the source.
 */
function playableCopy(sourceHeight: number, sourceWidth: number | null): RenditionPlan {
  const shortSide =
    sourceWidth && Number.isFinite(sourceWidth) && sourceWidth > 0
      ? Math.min(sourceWidth, sourceHeight)
      : sourceHeight;
  const scale = Math.min(1, PLAYABLE_COPY_MAX_SHORT_SIDE / shortSide);
  const height = Math.max(2, Math.floor((sourceHeight * scale) / 2) * 2);

  // Compressed like the ladder step of the same class, so a copy made here and
  // a copy made by the ladder look alike.
  const settled = shortSide * scale;
  const step = LADDER.find((candidate) => candidate <= settled) ?? 480;
  return { height, ...SETTINGS[step] };
}

/**
 * What the worker makes, as the admin worker page compares it.
 *
 * Reported by the worker in its heartbeat and computed again by the web
 * process, each from its own `TRANSCODE` and `LIGHTER_COPIES`. Change either
 * and restart only one of them, and the page says they disagree — which is the
 * failure it exists to catch. One rule rather than two, because with
 * transcoding off the ladder has nothing left to say.
 */
export function renditionRules(lighterCopies: boolean, transcode: boolean): Record<string, string> {
  if (!transcode) return { ladder: "Tắt transcode, phát tệp gốc" };
  return { ladder: lighterCopies ? LADDER.join(", ") : "Tắt, chỉ dựng bản phát được" };
}

/** The least any encode is allowed, whatever its length: the old fixed limit, doubled. */
export const ENCODE_TIMEOUT_FLOOR_MS = 60 * 60_000;

/** For a video whose length ffprobe could not tell: long, rather than cut short. */
export const ENCODE_TIMEOUT_UNKNOWN_MS = 6 * 60 * 60_000;

/**
 * How long one encode may run before ffmpeg is stopped and the copy called
 * failed.
 *
 * Four times the video's own length. It used to be thirty minutes for
 * anything, which a long AV1 master does not fit: a 97-minute 1080p60 file took
 * nineteen minutes to copy on a desktop CPU, a fifth of its length, and a small
 * server takes several times that. Four times the length leaves room for a
 * machine twenty times slower than that desktop, and still ends an ffmpeg that
 * has hung rather than holding the queue for ever.
 */
export function encodeTimeoutMs(durationMs: number | null): number {
  if (!durationMs || !Number.isFinite(durationMs) || durationMs <= 0) {
    return ENCODE_TIMEOUT_UNKNOWN_MS;
  }
  return Math.max(ENCODE_TIMEOUT_FLOOR_MS, durationMs * 4);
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
  /**
   * What to make. Decided once, by the caller, which has the whole asset in
   * hand: this used to re-derive a plan from the height alone and so could
   * disagree with the worker about whether an unplayable master gets a copy.
   */
  plans: RenditionPlan[];
  /**
   * Milliseconds before the whole run is abandoned. The worker passes
   * `encodeTimeoutMs` of the video's length; the fallback is only for callers
   * that do not know it.
   */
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
  const { plans } = input;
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
      // Eight bits, always. An iPhone records HDR as 10-bit HEVC, and x264
      // left to itself keeps that depth — which produces a High 10 stream no
      // hardware decoder on a phone or in a browser can read. It does not fail
      // cleanly either: the picture arrives as coloured stripes, because the
      // decoder is reading ten-bit samples as eight. This is the line that
      // makes "H.264 in MP4 whatever the source was" true.
      //
      // The colour of an HDR master goes flat rather than being tone-mapped;
      // that needs zscale, which is not in every ffmpeg build, and a flat
      // picture that plays beats a correct one that does not exist.
      "-pix_fmt",
      "yuv420p",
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
      timeoutMs: input.timeoutMs ?? ENCODE_TIMEOUT_FLOOR_MS,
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
