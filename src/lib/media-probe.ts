/**
 * Reads the video codec out of a file's container, in the browser.
 *
 * The server is the authority: it runs ffprobe on the assembled file, refuses
 * what nothing here can decode, and has the worker copy what not every player
 * plays. But it only gets to do that once every byte has arrived, so a 2 GB
 * file in the wrong codec costs a full upload to learn something that is
 * written a few hundred kilobytes in.
 *
 * This reads those few hundred kilobytes and says the same thing sooner.
 *
 * It fails open on purpose. A container this cannot parse, a `moov` box in an
 * unusual place, a codec not in the table — all of it returns `null`, the
 * upload proceeds, and the server decides as before. Blocking a valid file
 * because a parser was too strict would be worse than the wait it saves.
 */

import { SUPPORTED_VIDEO_CODECS, TRANSCODABLE_VIDEO_CODECS } from "@/lib/constants";
import { formatForFile } from "@/lib/media-kind";

/** How much of each end to read. `moov` sits at one or the other. */
const HEAD_BYTES = 512 * 1024;
const TAIL_BYTES = 2 * 1024 * 1024;

/** `moov`, as the bytes the tail is searched for. */
const MOOV = [0x6d, 0x6f, 0x6f, 0x76] as const;

/**
 * MP4 sample-entry formats, and WebM codec ids, mapped to what ffprobe calls
 * them — so a refusal here and a refusal from the server read identically.
 */
const MP4_CODECS: Record<string, string> = {
  avc1: "h264",
  avc3: "h264",
  hvc1: "hevc",
  hev1: "hevc",
  av01: "av1",
  vp08: "vp8",
  vp09: "vp9",
  mp4v: "mpeg4",
  // Every ProRes profile has its own sample-entry type; a Proxy export read as
  // "unknown" would fall through to the server, which is not wrong, just late.
  apco: "prores",
  apcs: "prores",
  apcn: "prores",
  apch: "prores",
  ap4h: "prores",
  ap4x: "prores",
};

const WEBM_CODECS: Record<string, string> = {
  V_VP8: "vp8",
  V_VP9: "vp9",
  V_AV1: "av1",
  "V_MPEG4/ISO/AVC": "h264",
};

/**
 * `transcode` is accepted: the file goes up, the worker makes an H.264 copy,
 * and the person is told there will be a wait before the first play. It must
 * not disable the button like `refused` — before it existed, HEVC did exactly
 * that. AV1 used to have a verdict of its own, a warning that Safari might not
 * play it; since D138 it is copied like HEVC, so there is nothing left to warn
 * about.
 */
export type CodecVerdict = "ok" | "transcode" | "refused" | "unknown";

/**
 * What will happen to a file in this codec.
 *
 * `unknown` means the codec could not be read, and the upload proceeds: the
 * server decides, as it did before any of this existed.
 */
export function assessCodec(codec: string | null): CodecVerdict {
  if (!codec) return "unknown";
  if (SUPPORTED_VIDEO_CODECS.some((supported) => codec.includes(supported))) return "ok";
  if (TRANSCODABLE_VIDEO_CODECS.some((entry) => codec.includes(entry))) return "transcode";
  return "refused";
}

const ASCII = new TextDecoder("latin1");

function fourcc(bytes: Uint8Array, offset: number): string {
  return ASCII.decode(bytes.subarray(offset, offset + 4));
}

/**
 * Walks ISO base media boxes looking for the first sample description.
 *
 * Only the containers on the path to `stsd` are descended into, so this never
 * wanders into media data. Depth is bounded because that path is fixed.
 */
function findSampleFormat(bytes: Uint8Array, start: number, end: number, depth = 0): string | null {
  const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl"]);
  let offset = start;

  while (offset + 8 <= end && depth < 8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, Math.min(8, end - offset));
    let size = view.getUint32(0);
    const type = fourcc(bytes, offset + 4);
    let header = 8;

    // A size of 1 means the real length is a 64-bit field after the type.
    if (size === 1) {
      if (offset + 16 > end) return null;
      const large = new DataView(bytes.buffer, bytes.byteOffset + offset + 8, 8);
      const high = large.getUint32(0);
      // Anything past 4 GiB is media data we are not walking into anyway.
      if (high !== 0) return null;
      size = large.getUint32(4);
      header = 16;
    }

    // Size 0 means "to the end of the file"; a size under the header is corrupt.
    if (size === 0) size = end - offset;
    if (size < header) return null;

    if (type === "stsd") {
      // stsd: 4 bytes version+flags, 4 bytes entry count, then sample entries,
      // each of which is a box whose type is the codec.
      const entries = offset + header + 8;
      return entries + 8 <= end ? fourcc(bytes, entries + 4) : null;
    }

    if (CONTAINERS.has(type)) {
      const found = findSampleFormat(
        bytes,
        offset + header,
        Math.min(offset + size, end),
        depth + 1,
      );
      if (found) return found;
    }

    offset += size;
  }

  return null;
}

/** Reads the EBML CodecID string, which WebM stores as plain ASCII. */
function findWebmCodec(bytes: Uint8Array): string | null {
  // CodecID is element 0x86. Searching for the marker rather than parsing the
  // whole EBML tree: this is a hint, and a wrong guess only costs the upload
  // proceeding as it does today.
  for (let i = 0; i + 2 < bytes.length; i += 1) {
    if (bytes[i] !== 0x86) continue;

    // The size is an EBML variable-length integer: the leading one-bit marks
    // how many bytes it occupies and is not part of the value. Reading it as a
    // plain byte is what made every real WebM come back unknown.
    const first = bytes[i + 1];
    let length: number;
    let header: number;
    if (first & 0x80) {
      length = first & 0x7f;
      header = 2;
    } else if (first & 0x40) {
      length = ((first & 0x3f) << 8) | bytes[i + 2];
      header = 3;
    } else {
      continue;
    }

    // Only short strings are plausible codec ids.
    if (length < 4 || length > 24 || i + header + length > bytes.length) continue;

    const value = ASCII.decode(bytes.subarray(i + header, i + header + length));
    if (WEBM_CODECS[value]) return WEBM_CODECS[value];
  }
  return null;
}

/** The codec name, or null when it could not be determined. */
export function readCodecFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 16) return null;

  // An ISO container starts with a box; `ftyp` is the conventional first one.
  const isIso = fourcc(bytes, 4) === "ftyp" || fourcc(bytes, 4) === "moov";
  if (isIso) {
    const format = findSampleFormat(bytes, 0, bytes.length);
    return format ? (MP4_CODECS[format] ?? null) : null;
  }

  // Matroska/WebM magic.
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return findWebmCodec(bytes);
  }

  return null;
}

/**
 * Reads the codec from a file the user just picked.
 *
 * Reads at most the first 512 KB and the last 2 MB, because `moov` is at one
 * end or the other, and a file written without faststart puts it at the back.
 */
export async function readVideoCodec(file: File): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  const fromHead = readCodecFromBytes(head);
  if (fromHead) return fromHead;

  if (file.size <= HEAD_BYTES) return null;

  // The tail slice starts mid-box, so the ISO walker cannot be used on it.
  // Find `moov` in it and walk from there.
  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - TAIL_BYTES)).arrayBuffer());

  // Byte by byte rather than as text: this runs at every offset of two
  // megabytes, and decoding four bytes into a string each time took a second
  // or two in a browser — the wait before the upload dialog opened (D155).
  for (let i = 0; i + 8 <= tail.length; i += 1) {
    if (
      tail[i + 4] !== MOOV[0] ||
      tail[i + 5] !== MOOV[1] ||
      tail[i + 6] !== MOOV[2] ||
      tail[i + 7] !== MOOV[3]
    ) {
      continue;
    }
    const format = findSampleFormat(tail, i, tail.length);
    if (format) return MP4_CODECS[format] ?? null;
  }

  return findWebmCodec(tail);
}

export interface CodecNotice {
  verdict: CodecVerdict;
  message: string;
}

/**
 * What happens next, for every file that is copied.
 *
 * No rate is promised. "A minute per twenty minutes of video" was measured on
 * short HEVC clips; a 97-minute 1080p60 AV1 file took nineteen minutes on a
 * desktop CPU, and a small server takes longer.
 */
const COPY_WAIT =
  "Cứ tải lên: bản gốc được giữ nguyên và một bản MP4 H.264 sẽ được dựng để phát. Video càng dài càng phải chờ lâu.";

/** What happens instead while transcoding is off: nothing is copied (D162). */
const AS_UPLOADED =
  "Máy chủ đang tắt transcode, nên tệp gốc sẽ được phát nguyên trạng: trình duyệt nào không đọc được định dạng này sẽ không phát được, nhưng vẫn tải về được.";

/**
 * What to say about a file's codec, or nothing if there is nothing to say.
 *
 * Read from the file's own header the moment it is picked, so a codec the
 * server would refuse is not learned after a multi-gigabyte upload. Shared
 * because a file can be chosen in two places — the dialog's own picker and a
 * drop on the board — and both have to say the same thing about it.
 *
 * `transcode` is the server's `TRANSCODE`, which decides what happens to a
 * file that would be copied: with it off, nobody waits for a copy, and the
 * person is told the original is what plays.
 */
export async function describeCodec(
  file: File,
  options: { transcode?: boolean } = {},
): Promise<CodecNotice | null> {
  const next = options.transcode === false ? AS_UPLOADED : COPY_WAIT;
  // Only video has a codec this can read, and only video can be refused for
  // one. Sound and pictures fall through to the server, which is the authority
  // anyway — reading half a megabyte of a JPEG to learn nothing is just a
  // slower way of proceeding.
  if (formatForFile(file)?.kind !== "video") return null;

  try {
    const codec = await readVideoCodec(file);
    const verdict = assessCodec(codec);

    // Unreadable containers come back unknown and are left to the server.
    if (verdict === "refused") {
      return {
        verdict,
        message: `Tệp này là ${codec!.toUpperCase()}, định dạng không được hỗ trợ. Hãy chuyển sang MP4 hoặc MOV (H.264, HEVC hoặc AV1) hay WebM (VP8, VP9 hoặc AV1) rồi tải lên.`,
      };
    }
    // The container's say, mirrored from the server: anything but an MP4 is
    // copied whatever it holds, so the person is told about the wait here
    // rather than finding out from the card.
    const extension = formatForFile(file)?.extension;
    if (extension === "mov") {
      return {
        verdict: "transcode",
        message: `Tệp QuickTime (.mov) không phát ổn định trên mọi trình duyệt. ${next}`,
      };
    }
    if (extension === "webm") {
      return {
        verdict: "transcode",
        message: `Tệp WebM không phát được trên mọi trình duyệt và điện thoại. ${next}`,
      };
    }
    if (verdict === "transcode") {
      return {
        verdict,
        message: `Tệp này là ${codec!.toUpperCase()}, không phát được trên mọi trình duyệt và điện thoại. ${next}`,
      };
    }
    return null;
  } catch {
    // Reading the file is a courtesy; failing at it changes nothing.
    return null;
  }
}
