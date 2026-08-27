import {
  SUPPORTED_AUDIO_CODECS,
  SUPPORTED_STANDALONE_AUDIO_CODECS,
  SUPPORTED_VIDEO_CODECS,
} from "@/lib/constants";
import type { MediaKind } from "@/lib/media-kind";
import type { MediaMetadata } from "@/server/video/metadata";

/**
 * Browser playability check.
 *
 * Nothing is transcoded on the way in, so an incompatible file is stored but
 * marked `error` with an explanation instead of silently failing to play.
 *
 * What counts as compatible depends on what the file is. The obvious trap is
 * the codec lists: a still image arrives as an `mjpeg` or `png` "video stream"
 * and would fail a video check outright, and PCM audio is perfectly playable
 * from a WAV while being unplayable from an MP4. So the question is asked once
 * per kind rather than once for everything.
 */

export interface CompatibilityResult {
  playable: boolean;
  reason: string | null;
}

const PLAYABLE: CompatibilityResult = { playable: true, reason: null };

function matches(codec: string | null, supported: readonly string[]): boolean {
  if (!codec) return false;
  return supported.some((entry) => codec.includes(entry));
}

export function checkCompatibility(
  metadata: Pick<MediaMetadata, "videoCodec" | "audioCodec" | "formatName">,
  kind: MediaKind = "video",
): CompatibilityResult {
  if (kind === "script") {
    // Nothing to decode. Whether it can be *read* was already settled by the
    // extractor, which refuses a document it could not turn into text.
    return PLAYABLE;
  }

  if (kind === "image") {
    // The accepted image formats are exactly the ones every current browser
    // renders, and the upload gate has already refused anything else. There is
    // no per-codec question left to ask.
    return PLAYABLE;
  }

  if (kind === "audio") {
    if (!matches(metadata.audioCodec, SUPPORTED_STANDALONE_AUDIO_CODECS)) {
      return {
        playable: false,
        reason: `Codec tiếng ${metadata.audioCodec ?? "không xác định và"} không phát được trên trình duyệt. Hãy tải lên MP3, M4A (AAC), WAV, OGG (Opus hoặc Vorbis) hay FLAC.`,
      };
    }
    return PLAYABLE;
  }

  if (!matches(metadata.videoCodec, SUPPORTED_VIDEO_CODECS)) {
    return {
      playable: false,
      reason: `Codec hình ${metadata.videoCodec ?? "không xác định và"} không được hỗ trợ. Hãy tải lên MP4 (H.264 hoặc AV1) hay WebM (VP8, VP9 hoặc AV1).`,
    };
  }

  // No audio track at all is fine in a video.
  if (metadata.audioCodec && !matches(metadata.audioCodec, SUPPORTED_AUDIO_CODECS)) {
    return {
      playable: false,
      reason: `Codec tiếng ${metadata.audioCodec} không phát được trên trình duyệt. Hãy tải lên MP4 với tiếng AAC, hoặc WebM với Opus hay Vorbis.`,
    };
  }

  return PLAYABLE;
}
