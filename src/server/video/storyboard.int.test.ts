import { afterAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { generateStoryboard, STORYBOARD_TILE_WIDTH } from "@/server/video/storyboard";
import { probeImageSize } from "@/server/video/metadata";

/**
 * The real ffmpeg run.
 *
 * Worth doing against a real file rather than a mock: the cell size is measured
 * from what ffmpeg produced, not predicted, precisely because ffmpeg rounds a
 * scaled height to an even number. A test that stubbed the command would agree
 * with a prediction that the browser then disagrees with, and the symptom is a
 * preview showing the seam between two frames.
 */

const FIXTURE = path.resolve("src/test/fixtures/sample-5s.mp4");
const directories: string[] = [];

async function workspace(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "storyboard-"));
  directories.push(directory);
  return directory;
}

afterAll(async () => {
  await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("generating a storyboard", () => {
  it("produces a sheet whose cells match the geometry it reports", async () => {
    const outputPath = path.join(await workspace(), "storyboard.jpg");

    const result = await generateStoryboard({
      sourcePath: FIXTURE,
      outputPath,
      durationMs: 5_000,
    });

    expect(result).not.toBeNull();
    expect(result!.count).toBe(10);
    expect(result!.tileWidth).toBe(STORYBOARD_TILE_WIDTH);

    // The sheet on disk has to be exactly the grid the client will index into.
    const size = await probeImageSize(outputPath);
    expect(size).toEqual({
      width: result!.columns * result!.tileWidth,
      height: result!.rows * result!.tileHeight,
    });
  }, 60_000);

  it("keeps the source aspect ratio in every cell", async () => {
    const outputPath = path.join(await workspace(), "storyboard.jpg");
    const result = await generateStoryboard({
      sourcePath: FIXTURE,
      outputPath,
      durationMs: 5_000,
    });

    // The fixture is 16:9; an even-rounded height off 160 wide is 90.
    expect(result!.tileHeight).toBe(90);
  }, 60_000);

  it("returns nothing rather than throwing when there is no duration", async () => {
    const outputPath = path.join(await workspace(), "storyboard.jpg");
    expect(
      await generateStoryboard({ sourcePath: FIXTURE, outputPath, durationMs: null }),
    ).toBeNull();
  });

  it("returns nothing rather than throwing when the file cannot be read", async () => {
    // A failed storyboard costs a preview; it must never cost the upload.
    const directory = await workspace();
    expect(
      await generateStoryboard({
        sourcePath: path.join(directory, "not-here.mp4"),
        outputPath: path.join(directory, "storyboard.jpg"),
        durationMs: 5_000,
      }),
    ).toBeNull();
  }, 60_000);
});
