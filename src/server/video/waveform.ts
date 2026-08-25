import "server-only";
import { stat } from "node:fs/promises";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { runCommand } from "@/server/video/run-command";

/**
 * The picture of a sound, drawn across the whole of its duration.
 *
 * This is what a storyboard is for video: something on the timeline to aim at.
 * Without it, finding the moment worth commenting on in a forty-minute
 * voiceover means dragging blindly and listening, and the reviewer cannot see
 * the pause they want to talk about even though it is the most visible thing
 * in the file.
 *
 * Best-effort, like the poster and the storyboard. A failure leaves the version
 * without a waveform and the timeline falls back to a plain bar.
 */

const WAVEFORM_TIMEOUT_MS = 120_000;

/**
 * Wide enough that stretching it across a timeline still resolves individual
 * beats, small enough that the PNG stays a few kilobytes — it is two colours
 * and compresses extremely well.
 */
export const WAVEFORM_WIDTH = 2000;
export const WAVEFORM_HEIGHT = 120;

/**
 * How amplitude maps to height.
 *
 * Linear is the honest mapping and the wrong one: a voiceover recorded at
 * -18 dB — which is to say, a normal one — draws as a hairline that tells the
 * reviewer nothing. Logarithmic overcorrects and saturates almost everything
 * into a solid block, which tells them just as little. Square root sits
 * between: quiet material becomes visible while loud still reads as clearly
 * louder, which is the only property the timeline actually needs.
 */
const AMPLITUDE_SCALE = "sqrt";

export interface GenerateWaveformInput {
  sourcePath: string;
  outputPath: string;
}

export interface GeneratedWaveform {
  width: number;
  height: number;
}

export async function generateWaveform(
  input: GenerateWaveformInput,
): Promise<GeneratedWaveform | null> {
  try {
    await runCommand(
      env().FFMPEG_PATH,
      [
        "-y",
        "-i",
        input.sourcePath,
        "-filter_complex",
        // Mixed to mono first: a stereo source otherwise draws one waveform per
        // channel stacked vertically, which halves the detail without adding
        // anything a reviewer acts on.
        `aformat=channel_layouts=mono,showwavespic=s=${WAVEFORM_WIDTH}x${WAVEFORM_HEIGHT}:colors=#ffffff:scale=${AMPLITUDE_SCALE}`,
        "-frames:v",
        "1",
        input.outputPath,
      ],
      { timeoutMs: WAVEFORM_TIMEOUT_MS },
    );
  } catch {
    logger.warn({ action: "waveform.generate", resultCode: "FAILED" });
    return null;
  }

  // Exit code alone is not proof: ffmpeg can exit 0 having written nothing,
  // and a recorded waveform whose file is absent leaves the stage pointing at
  // a missing image rather than falling back to the icon.
  try {
    if ((await stat(input.outputPath)).size === 0) throw new Error("empty");
  } catch {
    logger.warn({ action: "waveform.generate", resultCode: "EMPTY" });
    return null;
  }

  // Drawn white on transparent so the screen can tint it: the component uses
  // the image as a CSS mask, which keeps the waveform the same colour as the
  // rest of the stage in either theme.
  return { width: WAVEFORM_WIDTH, height: WAVEFORM_HEIGHT };
}
