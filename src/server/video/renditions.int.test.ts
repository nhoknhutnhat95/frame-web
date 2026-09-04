import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateRenditions } from "@/server/video/renditions";
import { runCommand } from "@/server/video/run-command";

/**
 * What comes out of the encoder, run for real.
 *
 * The planner is unit-tested next door; this is about the file itself, and the
 * one thing about it that cannot be reasoned out from the arguments: the depth
 * x264 chooses. Left alone it matches the source, and a ten-bit source then
 * yields a High 10 stream — which ffprobe reads back happily and no phone can
 * decode. On a device it does not fail, it stripes: the picture arrives as
 * bands of green and red, because the decoder reads ten-bit samples as eight.
 *
 * Every iPhone shooting HDR produces such a master, so this is the common case
 * rather than an exotic one.
 */

const FFMPEG = process.env.FFMPEG_PATH ?? "ffmpeg";

let directory: string;

/** A source of a given pixel format, from ffmpeg's own test pattern. */
async function makeSource(name: string, pixelFormat: string): Promise<string> {
  const output = path.join(directory, name);
  await runCommand(
    FFMPEG,
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=1280x720:rate=10:duration=1",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      pixelFormat,
      output,
    ],
    { timeoutMs: 180_000 },
  );
  return output;
}

async function probe(file: string, entries: string): Promise<string> {
  const { stdout } = await runCommand(
    process.env.FFPROBE_PATH ?? "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      `stream=${entries}`,
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      file,
    ],
    { timeoutMs: 60_000 },
  );
  return stdout.trim();
}

describe("encoding a rendition", () => {
  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "frame-review-renditions-"));
  }, 30_000);

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("writes eight-bit H.264 from a ten-bit master", async () => {
    const source = await makeSource("master-10bit.mp4", "yuv420p10le");
    expect(await probe(source, "pix_fmt")).toBe("yuv420p10le");

    const produced = await generateRenditions({
      sourcePath: source,
      outputPathFor: (height) => path.join(directory, `rendition-${height}.mp4`),
      plans: [{ height: 480, crf: 28, audioBitrate: "96k" }],
    });

    expect(produced).toHaveLength(1);

    const rendition = path.join(directory, "rendition-480.mp4");
    expect(await probe(rendition, "codec_name")).toBe("h264");
    expect(await probe(rendition, "pix_fmt")).toBe("yuv420p");
    // High 10 is what the profile reads when the depth carried through, and is
    // the whole difference between a video that plays and one that stripes.
    expect(await probe(rendition, "profile")).toBe("High");
  }, 300_000);

  it("leaves an eight-bit master eight-bit", async () => {
    const source = await makeSource("master-8bit.mp4", "yuv420p");

    const produced = await generateRenditions({
      sourcePath: source,
      outputPathFor: (height) => path.join(directory, `plain-${height}.mp4`),
      plans: [{ height: 480, crf: 28, audioBitrate: "96k" }],
    });

    expect(produced).toHaveLength(1);
    expect(await probe(path.join(directory, "plain-480.mp4"), "pix_fmt")).toBe("yuv420p");
  }, 300_000);
});
