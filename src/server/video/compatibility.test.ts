import { describe, expect, it } from "vitest";
import { checkCompatibility } from "@/server/video/compatibility";

/**
 * The three answers a codec can get, and which files get which.
 *
 * The one that matters most is the middle one. HEVC is what every iPhone
 * records by default, no browser plays it, and the transcode worker turns it
 * into H.264 in about a minute. Folding it into "refused" — which is what
 * happened before this existed — sent every client who filmed on a phone away
 * with instructions to re-export, while a process one collection away could
 * have handled it.
 */

const video = (videoCodec: string | null, audioCodec: string | null = "aac") => ({
  videoCodec,
  audioCodec,
  formatName: "mov,mp4,m4a,3gp,3g2,mj2",
});

describe("what a browser can play", () => {
  it("plays H.264 and the WebM codecs as they are", () => {
    for (const codec of ["h264", "avc1", "vp8", "vp9", "av1", "av01"]) {
      expect(checkCompatibility(video(codec))).toEqual({
        playable: true,
        transcodable: true,
        reason: null,
      });
    }
  });

  it("keeps an HEVC file and has the worker make the copies", () => {
    const result = checkCompatibility(video("hevc"));

    expect(result.playable).toBe(false);
    expect(result.transcodable).toBe(true);
    // The reason is shown while the copies are being made, so it has to say
    // that something is happening rather than that something is wrong.
    expect(result.reason).toContain("đang được dựng");
  });

  it("treats every codec the worker reads the same way", () => {
    // MPEG-4 Part 2 is what an older phone wrote into an .mp4; ProRes is what
    // an editor exports. Neither plays in a browser, both decode in ffmpeg.
    for (const codec of ["h265", "mpeg4", "prores"]) {
      expect(checkCompatibility(video(codec))).toMatchObject({
        playable: false,
        transcodable: true,
      });
    }
  });

  it("does not ask about the audio track of a file that is being re-encoded anyway", () => {
    // PCM in an MP4 would be refused on a playable file. The rendition carries
    // AAC whatever the source had, so here it is simply not a question.
    expect(checkCompatibility(video("hevc", "pcm_s16le")).transcodable).toBe(true);
  });

  it("still refuses what nothing here can decode", () => {
    const result = checkCompatibility(video("wmv3"));

    expect(result).toMatchObject({ playable: false, transcodable: false });
    expect(result.reason).toContain("không được hỗ trợ");
  });

  it("refuses a playable picture with an unplayable soundtrack", () => {
    // Left as it was: the original is what plays for these, and the browser
    // would play the picture silently or not at all.
    const result = checkCompatibility(video("h264", "pcm_s16le"));

    expect(result).toMatchObject({ playable: false, transcodable: false });
    expect(result.reason).toContain("Codec tiếng");
  });

  it("names HEVC among the accepted formats in a refusal", () => {
    // The advice a refused uploader gets has to match what is now accepted;
    // telling them to avoid HEVC would be telling them to avoid the thing that
    // now works.
    expect(checkCompatibility(video("wmv3")).reason).toContain("HEVC");
  });

  it("asks nothing of a script or a still image", () => {
    expect(checkCompatibility(video(null, null), "script").playable).toBe(true);
    expect(checkCompatibility(video("mjpeg", null), "image").playable).toBe(true);
  });

  it("judges a standalone audio file by its own list", () => {
    expect(checkCompatibility(video(null, "pcm_s16le"), "audio").playable).toBe(true);
    expect(checkCompatibility(video(null, "wmav2"), "audio").playable).toBe(false);
  });

  /**
   * The container gets the last word.
   *
   * ffprobe reports a .mov and an .mp4 identically, so this is the one rule
   * that reads the extension. An iPhone writes H.264 into .mov and Firefox
   * refuses the container, so even the codec every browser plays is kept and
   * transcoded when it arrives in QuickTime.
   */
  describe("a QuickTime container", () => {
    const mov = { container: "mov" };

    it("is transcoded even when it holds H.264", () => {
      const result = checkCompatibility(video("h264"), "video", mov);

      expect(result).toMatchObject({ playable: false, transcodable: true });
      expect(result.reason).toContain("QuickTime");
    });

    it("is transcoded when it holds HEVC, as it would be anyway", () => {
      expect(checkCompatibility(video("hevc"), "video", mov).transcodable).toBe(true);
    });

    it("is still refused when nothing can decode what is inside", () => {
      expect(checkCompatibility(video("wmv3"), "video", mov).transcodable).toBe(false);
    });

    it("changes nothing for an MP4", () => {
      expect(checkCompatibility(video("h264"), "video", { container: "mp4" }).playable).toBe(true);
    });
  });
});
