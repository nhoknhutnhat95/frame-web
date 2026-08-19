import { FALLBACK_FPS } from "@/lib/constants";

/** Pure time-formatting helpers shared by the player, comments and tests. */

function pad(value: number, length = 2): string {
  return Math.abs(Math.trunc(value)).toString().padStart(length, "0");
}

function safeMs(ms: number): number {
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

export function normalizeFps(fps: number | null | undefined): number {
  return Number.isFinite(fps) && (fps ?? 0) > 0 ? (fps as number) : FALLBACK_FPS;
}

/** `MM:SS` under an hour, `HH:MM:SS` from one hour up. */
export function formatStandardTime(ms: number): string {
  const totalSeconds = Math.floor(safeMs(ms) / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

/** Zero-based frame index at a given timestamp. */
export function frameAtMs(ms: number, fps: number | null | undefined): number {
  return Math.floor((safeMs(ms) / 1000) * normalizeFps(fps));
}

/** Milliseconds at the start of a given frame index. */
export function msAtFrame(frame: number, fps: number | null | undefined): number {
  const safeFrame = Number.isFinite(frame) && frame > 0 ? Math.trunc(frame) : 0;
  return (safeFrame / normalizeFps(fps)) * 1000;
}

/** `current / total` when a duration is known, otherwise just the frame index. */
export function formatFrameNumber(
  ms: number,
  fps: number | null | undefined,
  durationMs?: number | null,
): string {
  const current = frameAtMs(ms, fps);
  if (durationMs == null || !Number.isFinite(durationMs) || durationMs <= 0) {
    return String(current);
  }
  return `${current} / ${frameAtMs(durationMs, fps)}`;
}

/** SMPTE-style non-drop-frame timecode: `HH:MM:SS:FF`. */
export function formatTimecode(ms: number, fps: number | null | undefined): string {
  const rate = normalizeFps(fps);
  const totalFrames = Math.floor((safeMs(ms) / 1000) * rate);
  const framesPerSecond = Math.max(1, Math.round(rate));
  const frames = totalFrames % framesPerSecond;
  const totalSeconds = Math.floor(totalFrames / framesPerSecond);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600) % 24;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}:${pad(frames)}`;
}

/**
 * ffprobe reports frame rates as fractions such as `30000/1001` or `25/1`.
 * Returns null for `0/0`, malformed input, or non-finite results.
 */
export function parseFrameRate(value: string | null | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const fraction = /^(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)$/.exec(trimmed);
  if (fraction) {
    const numerator = Number(fraction[1]);
    const denominator = Number(fraction[2]);
    if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
      return null;
    }
    const result = numerator / denominator;
    return Number.isFinite(result) && result > 0 ? result : null;
  }

  const direct = Number(trimmed);
  return Number.isFinite(direct) && direct > 0 ? direct : null;
}

/** Formats a frame rate for display: `30`, `29.97`, `23.976`. */
export function formatFps(fps: number | null | undefined): string {
  if (fps == null || !Number.isFinite(fps) || fps <= 0) return "Unknown";
  const rounded = Math.round(fps * 1000) / 1000;
  return Number.isInteger(rounded)
    ? `${rounded}`
    : rounded
        .toFixed(rounded < 100 ? 3 : 2)
        .replace(/0+$/, "")
        .replace(/\.$/, "");
}

/** Formats a timestamp using the viewer's chosen display mode. */
export function formatTimeByFormat(
  format: "standard" | "frames" | "timecode",
  ms: number,
  fps: number | null | undefined,
  durationMs?: number | null,
): string {
  switch (format) {
    case "frames":
      return formatFrameNumber(ms, fps, durationMs);
    case "timecode":
      return formatTimecode(ms, fps);
    default:
      return formatStandardTime(ms);
  }
}
