import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/lib/env";
import { probeVideo } from "@/server/video/metadata";

/**
 * The probe and the display matrix.
 *
 * A phone held upright records a landscape frame and a display matrix that
 * turns it; ffprobe reports the frame as stored. The probe used to hand those
 * numbers on, so a portrait clip was a landscape asset, and the review overlay
 * letterboxed it sideways. Real files through real ffprobe: the rule is about
 * what ffprobe says, so a stub of ffprobe would test only the stub.
 */

const run = promisify(execFile);
const FIXTURES = path.resolve("src/test/fixtures");

describe("probeVideo reads the picture as it is shown", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "probe-rotation-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** The 5-second sample remuxed with a display rotation, nothing re-encoded. */
  async function turned(degrees: number): Promise<string> {
    const output = path.join(dir, `turned-${degrees}.mp4`);
    await run(env().FFMPEG_PATH, [
      "-y",
      "-loglevel",
      "error",
      "-display_rotation",
      String(degrees),
      "-i",
      path.join(FIXTURES, "sample-5s.mp4"),
      "-c",
      "copy",
      output,
    ]);
    return output;
  }

  it("keeps a frame that is shown the way it is stored", async () => {
    const metadata = await probeVideo(path.join(FIXTURES, "sample-5s.mp4"));
    expect([metadata.width, metadata.height]).toEqual([640, 360]);
  });

  it("swaps the sides of a frame shown a quarter turn round", async () => {
    // The committed fixture: the sample with a 90° display matrix, which is
    // what an upright phone writes. ffprobe still says 640×360.
    const metadata = await probeVideo(path.join(FIXTURES, "sample-rotated.mp4"));
    expect([metadata.width, metadata.height]).toEqual([360, 640]);
  });

  it("swaps for the other quarter turns and not for a half turn", async () => {
    expect((await probeVideo(await turned(270))).width).toBe(360);
    expect((await probeVideo(await turned(-90))).width).toBe(360);
    expect((await probeVideo(await turned(180))).width).toBe(640);
  });
});
