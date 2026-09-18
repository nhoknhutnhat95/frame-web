import {
  SUPPORTED_AUDIO_CODECS,
  SUPPORTED_STANDALONE_AUDIO_CODECS,
  SUPPORTED_VIDEO_CODECS,
  TRANSCODABLE_VIDEO_CODECS,
} from "@/lib/constants";
import type { MediaKind } from "@/lib/media-kind";
import type { MediaMetadata } from "@/server/video/metadata";

/**
 * What can be done with a file in this codec.
 *
 * Three answers, not two. Every browser and phone plays the original as it is,
 * which since D138 means H.264 in an MP4; or not all of them do, but ffmpeg can
 * read the file and the transcode worker will make an H.264 copy that every one
 * of them plays; or nothing here can decode it at all. The middle
 * answer used to be folded into the last — "nothing is transcoded on the way
 * in" was true when this was written and stopped being true when the worker
 * arrived — so every iPhone clip, which is HEVC by default, was refused with an
 * instruction to re-export it, while a process sat one collection away that
 * could have made it playable in a minute.
 *
 * What counts as compatible depends on what the file is. The obvious trap is
 * the codec lists: a still image arrives as an `mjpeg` or `png` "video stream"
 * and would fail a video check outright, and PCM audio is perfectly playable
 * from a WAV while being unplayable from an MP4. So the question is asked once
 * per kind rather than once for everything.
 */

export interface CompatibilityResult {
  /** Every browser and phone can play the original file directly. */
  playable: boolean;
  /**
   * Something playable can be made from it. True whenever `playable` is, and
   * also for a codec the encoder reads but not every player does — the
   * original is kept, the worker makes the copies, and those are what gets
   * played.
   */
  transcodable: boolean;
  /** Why it is not playable, in the words shown to whoever uploaded it. */
  reason: string | null;
}

const PLAYABLE: CompatibilityResult = { playable: true, transcodable: true, reason: null };

function matches(codec: string | null, supported: readonly string[]): boolean {
  if (!codec) return false;
  return supported.some((entry) => codec.includes(entry));
}

function refused(reason: string): CompatibilityResult {
  return { playable: false, transcodable: false, reason };
}

/** The codec question alone, before the container gets its say. */
function byCodec(
  metadata: Pick<MediaMetadata, "videoCodec" | "audioCodec" | "formatName">,
  kind: MediaKind,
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
      return refused(
        `Codec tiếng ${metadata.audioCodec ?? "không xác định và"} không phát được trên trình duyệt. Hãy tải lên MP3, M4A (AAC), WAV, OGG (Opus hoặc Vorbis) hay FLAC.`,
      );
    }
    return PLAYABLE;
  }

  if (!matches(metadata.videoCodec, SUPPORTED_VIDEO_CODECS)) {
    if (matches(metadata.videoCodec, TRANSCODABLE_VIDEO_CODECS)) {
      // The copies the worker makes are H.264 with AAC whatever the source
      // carried, so the audio track is not asked about: it is re-encoded along
      // with the picture.
      return {
        playable: false,
        transcodable: true,
        reason: `Codec hình ${metadata.videoCodec} không phát được trên mọi trình duyệt và điện thoại. Bản gốc được giữ lại và một bản H.264 đang được dựng để phát.`,
      };
    }
    return refused(
      `Codec hình ${metadata.videoCodec ?? "không xác định và"} không được hỗ trợ. Hãy tải lên MP4 hoặc MOV (H.264, HEVC hoặc AV1) hay WebM (VP8, VP9 hoặc AV1).`,
    );
  }

  // No audio track at all is fine in a video.
  if (metadata.audioCodec && !matches(metadata.audioCodec, SUPPORTED_AUDIO_CODECS)) {
    return refused(
      `Codec tiếng ${metadata.audioCodec} không phát được trên trình duyệt. Hãy tải lên MP4 với tiếng AAC, hoặc WebM với Opus hay Vorbis.`,
    );
  }

  return PLAYABLE;
}

/** Why a container is copied whatever it holds, for the two the gate accepts. */
const CONTAINER_REASON: Record<string, string> = {
  mov: "Tệp QuickTime (.mov) không phát ổn định trên mọi trình duyệt. Bản gốc được giữ lại và một bản MP4 H.264 đang được dựng để phát.",
  webm: "Tệp WebM không phát được trên mọi trình duyệt và điện thoại. Bản gốc được giữ lại và một bản MP4 H.264 đang được dựng để phát.",
};

/**
 * Only an MP4 is streamed as it is; any other container is copied whatever it
 * holds.
 *
 * ffprobe cannot tell a `.mov` from an `.mp4` — both report the same format
 * string — so the container comes from the extension the upload settled on.
 * It matters because the codec question is not the whole question: an iPhone
 * writes H.264 into `.mov`, Chrome plays some of those and not others, and
 * Firefox refuses the container outright; a WebM is not a container every
 * phone opens, whatever is inside it. A file that plays on the uploader's Mac
 * and not on the client's laptop is exactly the failure a review tool exists
 * to prevent, so the master is kept and the worker's MP4 is what plays.
 */
export function checkCompatibility(
  metadata: Pick<MediaMetadata, "videoCodec" | "audioCodec" | "formatName">,
  kind: MediaKind = "video",
  options: { container?: string } = {},
): CompatibilityResult {
  const result = byCodec(metadata, kind);
  const container = options.container;
  if (kind === "video" && container && container !== "mp4" && result.transcodable) {
    return {
      playable: false,
      transcodable: true,
      reason:
        CONTAINER_REASON[container] ??
        `Tệp .${container} không phát được trên mọi trình duyệt và điện thoại. Bản gốc được giữ lại và một bản MP4 H.264 đang được dựng để phát.`,
    };
  }
  return result;
}
