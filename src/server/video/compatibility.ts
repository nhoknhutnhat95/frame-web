import { SUPPORTED_AUDIO_CODECS, SUPPORTED_VIDEO_CODECS } from "@/lib/constants";
import type { VideoMetadata } from "@/server/video/metadata";

/**
 * Browser playability check.
 *
 * The MVP does not transcode, so an incompatible file is stored but marked
 * `error` with an explanation instead of silently failing to play.
 */

export interface CompatibilityResult {
  playable: boolean;
  reason: string | null;
}

function isSupportedVideoCodec(codec: string | null): boolean {
  if (!codec) return false;
  return SUPPORTED_VIDEO_CODECS.some((supported) => codec.includes(supported));
}

function isSupportedAudioCodec(codec: string | null): boolean {
  // No audio track at all is fine.
  if (!codec) return true;
  return SUPPORTED_AUDIO_CODECS.some((supported) => codec.includes(supported));
}

export function checkCompatibility(
  metadata: Pick<VideoMetadata, "videoCodec" | "audioCodec" | "formatName">,
): CompatibilityResult {
  if (!isSupportedVideoCodec(metadata.videoCodec)) {
    return {
      playable: false,
      reason: `The video codec ${metadata.videoCodec ?? "is unknown and"} is not supported. Upload MP4 (H.264 or AV1) or WebM (VP8, VP9 or AV1).`,
    };
  }

  if (!isSupportedAudioCodec(metadata.audioCodec)) {
    return {
      playable: false,
      reason: `The audio codec ${metadata.audioCodec} cannot be played in a browser. Upload MP4 with AAC audio, or WebM with Opus or Vorbis.`,
    };
  }

  return { playable: true, reason: null };
}
