import { describe, expect, it } from "vitest";
import {
  ACCEPTED_EXTENSIONS,
  capabilitiesOf,
  formatForExtension,
  formatForFile,
  formatForMime,
  kindFromContentType,
  mediaElementFor,
  mediaKindOf,
  MEDIA_FORMATS,
  MEDIA_KINDS,
} from "@/lib/media-kind";

/**
 * The one place the app decides what a file is.
 *
 * Nearly everything downstream branches on the answer, so the cases worth
 * pinning here are the ones where a wrong answer is silent: a legacy row with
 * no kind recorded, a container whose magic bytes report a different name than
 * its MIME type, and the capability flags that decide whether a screen offers
 * a timeline at all.
 */

describe("formats", () => {
  it("maps every declared MIME type to a kind and an extension", () => {
    for (const [mime, format] of Object.entries(MEDIA_FORMATS)) {
      expect(MEDIA_KINDS).toContain(format.kind);
      expect(ACCEPTED_EXTENSIONS).toContain(format.extension);
      expect(formatForMime(mime)).toEqual(format);
    }
  });

  it("is case- and whitespace-insensitive about the MIME type", () => {
    expect(formatForMime("  IMAGE/PNG ")?.kind).toBe("image");
  });

  it("accepts the incorrect audio/mp3 spelling browsers still send", () => {
    expect(formatForMime("audio/mp3")).toEqual(formatForMime("audio/mpeg"));
  });

  it("refuses a format it does not understand", () => {
    expect(formatForMime("video/x-matroska")).toBeNull();
    expect(formatForMime("application/pdf")).toBeNull();
    expect(formatForExtension("exe")).toBeNull();
  });

  it("accepts QuickTime, by MIME type or by name alone", () => {
    // A .mov is the one container that is kept and always transcoded; the
    // table entry is what lets it through every derived gate at once. Windows
    // browsers report it as octet-stream, so the name has to be enough.
    expect(formatForMime("video/quicktime")).toEqual({ kind: "video", extension: "mov" });
    expect(
      formatForFile({ type: "application/octet-stream", name: "IMG_0421.MOV" })?.extension,
    ).toBe("mov");
    expect(kindFromContentType("video/quicktime")).toBe("video");
  });

  it("resolves an extension back to its kind", () => {
    expect(formatForExtension("flac")?.kind).toBe("audio");
    expect(formatForExtension("JPG")?.kind).toBe("image");
    expect(formatForExtension(".mp4")).toBeNull();
  });
});

describe("mediaKindOf", () => {
  it("reads the recorded kind", () => {
    expect(mediaKindOf({ kind: "audio", mimeType: "video/mp4" })).toBe("audio");
  });

  it("falls back to the MIME type when nothing was recorded", () => {
    expect(mediaKindOf({ mimeType: "image/webp" })).toBe("image");
  });

  it("reads a row from before the app held anything but video as video", () => {
    // The whole point of the fallback: a pre-existing database has no `kind`
    // anywhere, and every one of those rows is a video.
    expect(mediaKindOf({})).toBe("video");
    expect(mediaKindOf({ kind: null, mimeType: "video/mp4" })).toBe("video");
  });
});

describe("kindFromContentType", () => {
  it("agrees with the format table where it knows the type", () => {
    expect(kindFromContentType("audio/flac")).toBe("audio");
  });

  it("accepts a container reported under another name", () => {
    // WebM is Matroska, and magic-byte detection says so. Rejecting this would
    // refuse every WebM upload at the point the bytes are checked.
    expect(kindFromContentType("video/x-matroska")).toBe("video");
    expect(kindFromContentType("application/ogg")).toBeNull();
  });

  it("refuses something that is not media at all", () => {
    expect(kindFromContentType("application/x-msdownload")).toBeNull();
    expect(kindFromContentType("text/html")).toBeNull();
  });
});

describe("capabilities", () => {
  it("gives an image no timeline", () => {
    const image = capabilitiesOf("image");
    expect(image.hasTimeline).toBe(false);
    expect(image.hasPicture).toBe(true);
    expect(image.hasStoryboard).toBe(false);
    expect(image.hasWaveform).toBe(false);
  });

  it("gives audio a timeline but nothing to look at", () => {
    const audio = capabilitiesOf("audio");
    expect(audio.hasTimeline).toBe(true);
    expect(audio.hasPicture).toBe(false);
    // A waveform is what audio has instead of frames.
    expect(audio.hasWaveform).toBe(true);
    expect(audio.hasStoryboard).toBe(false);
  });

  it("only transcodes video", () => {
    expect(capabilitiesOf("video").hasRenditions).toBe(true);
    expect(capabilitiesOf("audio").hasRenditions).toBe(false);
    expect(capabilitiesOf("image").hasRenditions).toBe(false);
  });

  it("never claims both a storyboard and a waveform", () => {
    for (const kind of MEDIA_KINDS) {
      const capabilities = capabilitiesOf(kind);
      expect(capabilities.hasStoryboard && capabilities.hasWaveform).toBe(false);
      // Anything with frames to strip must have a picture to strip them from.
      if (capabilities.hasStoryboard) expect(capabilities.hasPicture).toBe(true);
      // A scrubber preview is only meaningful where there is a timeline.
      if (capabilities.hasWaveform) expect(capabilities.hasTimeline).toBe(true);
    }
  });
});

describe("mediaElementFor", () => {
  it("names the element each kind is shown in", () => {
    expect(mediaElementFor("video")).toBe("video");
    expect(mediaElementFor("audio")).toBe("audio");
    expect(mediaElementFor("image")).toBe("img");
  });
});
