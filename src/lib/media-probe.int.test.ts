import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assessCodec, describeCodec, readCodecFromBytes, readVideoCodec } from "@/lib/media-probe";
import { runCommand } from "@/server/video/run-command";

/**
 * Reading the codec out of real files, encoded by ffmpeg.
 *
 * Hand-built box structures would prove the walker steps correctly and nothing
 * about whether it survives what an encoder actually writes — where `moov` sits,
 * how the boxes nest, which sample entry appears first. So these are real files.
 *
 * The check exists to spare somebody a two-gigabyte upload that was always going
 * to be refused, so it has to agree with what ffprobe says on the far end. Every
 * expectation below is the name ffprobe uses.
 */

const SECONDS = 1;
let directory: string;

async function encode(name: string, args: string[]): Promise<Uint8Array> {
  const output = path.join(directory, name);
  await runCommand(
    process.env.FFMPEG_PATH ?? "ffmpeg",
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc=size=160x120:rate=10:duration=${SECONDS}`,
      ...args,
      output,
    ],
    { timeoutMs: 180_000 },
  );
  return new Uint8Array(await readFile(output));
}

describe("reading a codec from a container", () => {
  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "frame-review-probe-"));
  }, 30_000);

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("reads H.264 from an MP4", async () => {
    const bytes = await encode("h264.mp4", ["-c:v", "libx264", "-pix_fmt", "yuv420p"]);
    expect(readCodecFromBytes(bytes)).toBe("h264");
  }, 180_000);

  it("reads AV1 from an MP4", async () => {
    // The case that started this: accepted by the browser, refused by the app.
    const bytes = await encode("av1.mp4", [
      "-c:v",
      "libsvtav1",
      "-preset",
      "12",
      "-pix_fmt",
      "yuv420p",
    ]);
    expect(readCodecFromBytes(bytes)).toBe("av1");
  }, 180_000);

  it("reads VP9 from a WebM", async () => {
    const bytes = await encode("vp9.webm", [
      "-c:v",
      "libvpx-vp9",
      "-b:v",
      "200k",
      "-pix_fmt",
      "yuv420p",
    ]);
    expect(readCodecFromBytes(bytes)).toBe("vp9");
  }, 180_000);

  it("reads HEVC from an MP4", async () => {
    const bytes = await encode("hevc.mp4", [
      "-c:v",
      "libx265",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-tag:v",
      "hvc1",
    ]);
    expect(readCodecFromBytes(bytes)).toBe("hevc");
  }, 180_000);

  it("reads MPEG-4 Part 2 from an MP4", async () => {
    const bytes = await encode("mpeg4.mp4", ["-c:v", "mpeg4", "-q:v", "8", "-pix_fmt", "yuv420p"]);
    expect(readCodecFromBytes(bytes)).toBe("mpeg4");
  }, 180_000);

  it("reads a ProRes profile the table did not use to name", async () => {
    // Proxy is `apco`; only `apcn` and `ap4h` were listed, so an editor's
    // lightest export came back unknown and was left to the server.
    const bytes = await encode("prores.mov", ["-c:v", "prores_ks", "-profile:v", "0"]);
    expect(readCodecFromBytes(bytes)).toBe("prores");
  }, 180_000);

  it("tells the person a QuickTime file will be converted, even holding H.264", async () => {
    // The container rule mirrored from the server. The codec alone says "ok";
    // the .mov says there will be a wait, and the dialog must say so first.
    const bytes = await encode("h264.mov", ["-c:v", "libx264", "-preset", "ultrafast"]);
    const notice = await describeCodec(
      new File([bytes.slice()], "clip.mov", { type: "video/quicktime" }),
    );

    expect(notice?.verdict).toBe("transcode");
    expect(notice?.message).toContain("QuickTime");
  }, 180_000);

  /** A checked-in fixture as the picker would hand it over. */
  async function picked(fixture: string, name: string, type: string): Promise<File> {
    const bytes = await readFile(path.resolve("src/test/fixtures", fixture));
    return new File([bytes], name, { type });
  }

  it("says nothing about H.264 in an MP4, which plays as it is", async () => {
    expect(await describeCodec(await picked("sample-5s.mp4", "clip.mp4", "video/mp4"))).toBeNull();
  });

  it("tells the person an AV1 file will be converted", async () => {
    // Before D138 this was a warning that Safari might not play it.
    const notice = await describeCodec(await picked("sample-av1.mp4", "clip.mp4", "video/mp4"));

    expect(notice?.verdict).toBe("transcode");
    expect(notice?.message).toContain("AV1");
  });

  it("tells the person a WebM will be converted, whatever it holds", async () => {
    const notice = await describeCodec(await picked("sample-vp9.webm", "clip.webm", "video/webm"));

    expect(notice?.verdict).toBe("transcode");
    expect(notice?.message).toContain("WebM");
  });

  it("tells the person the original is what plays while transcoding is off (D162)", async () => {
    for (const [fixture, name, type] of [
      ["sample-av1.mp4", "clip.mp4", "video/mp4"],
      ["sample-vp9.webm", "clip.webm", "video/webm"],
      ["sample-h264.mov", "clip.mov", "video/quicktime"],
    ] as const) {
      const notice = await describeCodec(await picked(fixture, name, type), { transcode: false });

      // Still let through, and still told why it may not play everywhere.
      expect(notice?.verdict, name).toBe("transcode");
      expect(notice?.message, name).toContain("tắt transcode");
      expect(notice?.message, name).not.toContain("sẽ được dựng");
    }

    // On, the wait is promised as before.
    const on = await describeCodec(await picked("sample-av1.mp4", "clip.mp4", "video/mp4"), {
      transcode: true,
    });
    expect(on?.message).toContain("sẽ được dựng");
  });

  it("agrees with the server about what is accepted", () => {
    // The dialog refuses in advance only what the server would refuse on
    // arrival, so the two must not drift apart.
    expect(assessCodec("h264")).toBe("ok");

    // Accepted for the worker to convert, which is neither "ok" nor "refused":
    // the upload goes ahead and the person is told there will be a wait.
    expect(assessCodec("hevc")).toBe("transcode");
    expect(assessCodec("h265")).toBe("transcode");

    // Played in Chrome but not on every phone, so copied as well (D138).
    expect(assessCodec("av1")).toBe("transcode");
    expect(assessCodec("vp9")).toBe("transcode");
    expect(assessCodec("vp8")).toBe("transcode");

    expect(assessCodec("prores")).toBe("transcode");
    expect(assessCodec("mpeg4")).toBe("transcode");

    // Something still has to be refused, or the verdict has no teeth.
    expect(assessCodec("wmv3")).toBe("refused");

    // Unreadable is not the same as refused: the upload proceeds and the
    // server decides.
    expect(assessCodec(null)).toBe("unknown");
  });

  /* --- Failing open ------------------------------------------------------ */

  it("says nothing about a file it cannot parse", async () => {
    // Every one of these must return null rather than a guess: a wrong answer
    // here blocks an upload that would have worked.
    expect(readCodecFromBytes(new Uint8Array(0))).toBeNull();
    expect(readCodecFromBytes(new Uint8Array(64))).toBeNull();
    expect(readCodecFromBytes(new TextEncoder().encode("this is not a video at all"))).toBeNull();
  });

  it("says nothing when only the front of an MP4 is available", async () => {
    // Truncated before moov: inconclusive, so the upload goes ahead and the
    // server decides, exactly as it did before this existed.
    const bytes = await encode("truncated.mp4", ["-c:v", "libx264", "-pix_fmt", "yuv420p"]);
    expect(readCodecFromBytes(bytes.subarray(0, 32))).toBeNull();
  }, 180_000);

  it("does not mistake an unknown sample format for a known one", () => {
    // Built rather than encoded: "avc1" also appears among the ftyp brands, so
    // rewriting the first occurrence in a real file changes the wrong one.
    const box = (type: string, payload: Uint8Array) => {
      const out = new Uint8Array(8 + payload.length);
      new DataView(out.buffer).setUint32(0, out.length);
      out.set(new TextEncoder().encode(type), 4);
      out.set(payload, 8);
      return out;
    };

    const sampleEntry = (format: string) => {
      // stsd payload: version+flags, entry count, then one sample entry box.
      const entry = box(format, new Uint8Array(8));
      const payload = new Uint8Array(8 + entry.length);
      new DataView(payload.buffer).setUint32(4, 1);
      payload.set(entry, 8);
      return box("stsd", payload);
    };

    const nest = (format: string) =>
      new Uint8Array([
        ...box("ftyp", new TextEncoder().encode("isom")),
        ...box("moov", box("trak", box("mdia", box("minf", box("stbl", sampleEntry(format)))))),
      ]);

    // The same structure resolves when the format is known...
    expect(readCodecFromBytes(nest("avc1"))).toBe("h264");
    expect(readCodecFromBytes(nest("av01"))).toBe("av1");
    // ...and stays silent when it is not, rather than guessing.
    expect(readCodecFromBytes(nest("zzzz"))).toBeNull();
  });

  it("finds a moov written last, behind more media than the front read holds, quickly", async () => {
    // How a file not prepared for the web is laid out: the media first, the
    // index after it. The front read sees only media; the codec is in the last
    // two megabytes, which are searched for `moov` at every offset — and that
    // search is what the upload dialog waits on before it opens (D155).
    const box = (type: string, payload: Uint8Array) => {
      const out = new Uint8Array(8 + payload.length);
      new DataView(out.buffer).setUint32(0, out.length);
      out.set(new TextEncoder().encode(type), 4);
      out.set(payload, 8);
      return out;
    };
    const entry = box("hvc1", new Uint8Array(8));
    const stsd = new Uint8Array(8 + entry.length);
    new DataView(stsd.buffer).setUint32(4, 1);
    stsd.set(entry, 8);
    const moov = box("moov", box("trak", box("mdia", box("minf", box("stbl", box("stsd", stsd))))));
    const media = box("mdat", new Uint8Array(3 * 1024 * 1024).fill(0x6d));
    const file = new File(
      [box("ftyp", new TextEncoder().encode("isom")), media, moov],
      "not-for-the-web.mp4",
      { type: "video/mp4" },
    );

    const started = performance.now();
    expect(await readVideoCodec(file)).toBe("hevc");
    // Generous: this takes a few milliseconds. Decoding every four bytes into
    // text took a quarter of a second here and a second or two in a browser,
    // which is the wait somebody saw after dropping a file.
    expect(performance.now() - started).toBeLessThan(100);
  });
});
