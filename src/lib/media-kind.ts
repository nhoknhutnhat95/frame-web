/**
 * What kind of thing a file is, and what follows from that.
 *
 * A review tool that only held video could leave this implicit. Once audio and
 * images arrive, nearly every part of the app has to ask the same question —
 * does this have a timeline, does it have a picture, is it worth transcoding —
 * and the worst outcome is each part answering it its own way. So the question
 * is answered once, here, and everything else reads the answer.
 *
 * Note that the branches below are written as capabilities rather than as
 * `kind === "video"` checks. That is deliberate: a screen that asks "does this
 * have a timeline" keeps working when a fourth kind appears, while a screen
 * that asks "is this a video" quietly does the wrong thing.
 */

export type MediaKind = "video" | "audio" | "image" | "script";

export const MEDIA_KINDS = ["video", "audio", "image", "script"] as const;

/**
 * Accepted formats.
 *
 * Mostly the set a browser decodes by itself. The exception is QuickTime: a
 * `.mov` is accepted and always transcoded, because what an iPhone or an
 * editor puts in one is a codec browsers disagree about even when it is
 * H.264, and Firefox refuses the container outright. Anything outside this
 * table is refused at upload with a message naming what is accepted, rather
 * than stored and found unplayable later by a reviewer.
 */
/**
 * The extensions the storage layer may write.
 *
 * Declared here rather than derived from the table below, because the path
 * guard needs a closed set and the table needs something to be checked
 * against. `satisfies` makes the two agree: adding a format whose extension is
 * not listed here fails to compile.
 */
export type MediaExtension =
  | "mp4"
  | "mov"
  | "webm"
  | "mp3"
  | "m4a"
  | "wav"
  | "ogg"
  | "flac"
  | "jpg"
  | "png"
  | "webp"
  | "gif"
  | "avif"
  | "docx";

export interface MediaFormat {
  kind: MediaKind;
  /** What the stored file is named. Several MIME types may share one. */
  extension: MediaExtension;
}

export const MEDIA_FORMATS = {
  // --- Video ---------------------------------------------------------------
  "video/mp4": { kind: "video", extension: "mp4" },
  // Kept as uploaded, never streamed: the worker makes the MP4 that plays.
  "video/quicktime": { kind: "video", extension: "mov" },
  "video/webm": { kind: "video", extension: "webm" },

  // --- Audio ---------------------------------------------------------------
  // MP3 is `audio/mpeg` everywhere; the `audio/mp3` spelling is wrong but is
  // what some Windows browsers send, so it is accepted rather than argued with.
  "audio/mpeg": { kind: "audio", extension: "mp3" },
  "audio/mp3": { kind: "audio", extension: "mp3" },
  "audio/mp4": { kind: "audio", extension: "m4a" },
  "audio/x-m4a": { kind: "audio", extension: "m4a" },
  "audio/aac": { kind: "audio", extension: "m4a" },
  "audio/wav": { kind: "audio", extension: "wav" },
  "audio/x-wav": { kind: "audio", extension: "wav" },
  "audio/ogg": { kind: "audio", extension: "ogg" },
  "audio/flac": { kind: "audio", extension: "flac" },
  "audio/x-flac": { kind: "audio", extension: "flac" },

  // --- Image ---------------------------------------------------------------
  "image/jpeg": { kind: "image", extension: "jpg" },
  "image/png": { kind: "image", extension: "png" },
  "image/webp": { kind: "image", extension: "webp" },
  "image/gif": { kind: "image", extension: "gif" },
  "image/avif": { kind: "image", extension: "avif" },

  // --- Script --------------------------------------------------------------
  // Only the modern Word format. `.doc` is a different thing entirely — a
  // binary container whose only maintained readers are native office suites —
  // and the one JavaScript parser for it has been untouched since 2021, which
  // is not what you want reading files uploaded by other people. Word has
  // written .docx by default since 2007, so the fix is one Save As.
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    kind: "script",
    extension: "docx",
  },
} as const satisfies Record<string, MediaFormat>;

export const ACCEPTED_MIME_TYPES = Object.keys(MEDIA_FORMATS);

/** Every extension the storage layer may be asked to write. */
export const ACCEPTED_EXTENSIONS: MediaExtension[] = [
  ...new Set(Object.values(MEDIA_FORMATS).map((format) => format.extension)),
];

/**
 * The format declaring this extension.
 *
 * Several MIME types can share one extension — `audio/mpeg` and the incorrect
 * but common `audio/mp3` both mean `.mp3` — and they always agree on the kind,
 * so the first match is the answer.
 */
export function formatForExtension(extension: string): MediaFormat | null {
  const wanted = extension.trim().toLowerCase();
  return Object.values(MEDIA_FORMATS).find((format) => format.extension === wanted) ?? null;
}

export function formatForMime(mimeType: string): MediaFormat | null {
  const key = mimeType.trim().toLowerCase();
  return (MEDIA_FORMATS as Record<string, MediaFormat>)[key] ?? null;
}

/**
 * The kind of a stored asset.
 *
 * Falls back to reading the MIME type for anything written before `kind` was
 * recorded. Everything in a pre-existing database is video, so that is also
 * the last resort — an old row is never mistaken for something it is not.
 */
export function mediaKindOf(asset: { kind?: MediaKind | null; mimeType?: string }): MediaKind {
  if (asset.kind != null) return asset.kind;
  if (asset.mimeType) {
    const format = formatForMime(asset.mimeType);
    if (format) return format.kind;
  }
  return "video";
}

/**
 * What a content type says a file *is*, for cross-checking the bytes against
 * what was declared.
 *
 * Deliberately more forgiving than `formatForMime`, and used for a different
 * question. The format gate has already decided whether we accept this kind of
 * file; this only asks whether the contents agree with the claim, so that a
 * renamed executable is caught. Falling back to the top-level type is what
 * makes that work without a table of container aliases — magic-byte detection
 * reports WebM as `video/x-matroska` and an Ogg stream as any of several
 * spellings, all of which are still, correctly, video or audio.
 */
export function kindFromContentType(mimeType: string): MediaKind | null {
  const known = formatForMime(mimeType);
  if (known) return known.kind;

  const topLevel = mimeType.trim().toLowerCase().split("/")[0];
  if (topLevel === "video" || topLevel === "audio" || topLevel === "image") return topLevel;
  return null;
}

/** How a kind is named in a sentence addressed to a person. */
export function describeKind(kind: MediaKind): string {
  if (kind === "audio") return "an audio file";
  if (kind === "image") return "an image";
  if (kind === "script") return "a script";
  return "a video";
}

/* -------------------------------------------------------------------------- */
/* What each kind can do                                                       */
/* -------------------------------------------------------------------------- */

export interface MediaCapabilities {
  /**
   * It plays over time. A timeline is shown, comments anchor to a moment, and
   * playback speed means something.
   */
  hasTimeline: boolean;
  /**
   * There is something to look at. Annotations, zoom, guides and a poster all
   * depend on this — audio has none of them because there is no picture to put
   * them on.
   */
  hasPicture: boolean;
  /** Worth a worker making smaller copies to play instead. */
  hasRenditions: boolean;
  /** Frames along the scrubber. */
  hasStoryboard: boolean;
  /**
   * A waveform strip along the scrubber. The audio answer to a storyboard:
   * without it an audio timeline is a featureless bar, and finding the moment
   * you want to comment on means hunting by ear.
   */
  hasWaveform: boolean;
  /**
   * It is words. Comments anchor to a stretch of the text rather than to a
   * moment or a region of a picture, and the stage renders paragraphs.
   */
  hasText: boolean;
}

const CAPABILITIES: Record<MediaKind, MediaCapabilities> = {
  video: {
    hasTimeline: true,
    hasPicture: true,
    hasRenditions: true,
    hasStoryboard: true,
    hasWaveform: false,
    hasText: false,
  },
  audio: {
    hasTimeline: true,
    hasPicture: false,
    hasRenditions: false,
    hasStoryboard: false,
    hasWaveform: true,
    hasText: false,
  },
  image: {
    hasTimeline: false,
    hasPicture: true,
    hasRenditions: false,
    hasStoryboard: false,
    hasWaveform: false,
    hasText: false,
  },
  script: {
    hasTimeline: false,
    hasPicture: false,
    hasRenditions: false,
    hasStoryboard: false,
    hasWaveform: false,
    hasText: true,
  },
};

export function capabilitiesOf(kind: MediaKind): MediaCapabilities {
  return CAPABILITIES[kind];
}

/** The HTML element a kind is played in, for the screens that need to know. */
export function mediaElementFor(kind: MediaKind): "video" | "audio" | "img" | "article" {
  if (kind === "audio") return "audio";
  if (kind === "image") return "img";
  if (kind === "script") return "article";
  return "video";
}

/**
 * What a file claims to be, from its type and failing that its name.
 *
 * The same rule the upload session uses server-side, exported here so the
 * browser refuses exactly what the server would have refused. Two lists that
 * drift apart produce the worst kind of bug: a file the picker accepts and the
 * upload then rejects, after the bytes have been sent.
 *
 * The name is consulted second rather than not at all because browsers report
 * `application/octet-stream` for types they do not recognise, which on Windows
 * includes several ordinary formats.
 */
export function formatForFile(file: { type: string; name: string }): MediaFormat | null {
  const fromMime = formatForMime(file.type ?? "");
  if (fromMime) return fromMime;
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(file.name ?? "");
  return match ? formatForExtension(match[1]) : null;
}

/**
 * The MIME type to record for a format.
 *
 * Several spellings map to one format — `audio/mpeg` and the incorrect
 * `audio/mp3`, or the three names browsers use for M4A — and what gets stored
 * is served back as the `Content-Type`, so it should be the canonical one
 * rather than whichever the uploading browser happened to use. The table is
 * ordered with the canonical spelling first.
 */
export function mimeForExtension(extension: string): string | null {
  const wanted = extension.trim().toLowerCase();
  const entry = Object.entries(MEDIA_FORMATS).find(
    ([, candidate]) => candidate.extension === wanted,
  );
  return entry ? entry[0] : null;
}

export function canonicalMimeFor(format: MediaFormat): string {
  // Every format in the table came from an entry, so this cannot miss.
  return mimeForExtension(format.extension)!;
}

/** The MIME type a picked file should be uploaded as, browser-reported or not. */
export function mimeTypeForFile(file: { type: string; name: string }): string {
  const format = formatForFile(file);
  if (!format) return file.type ?? "";
  // A browser that recognised the file already named it correctly; only fill
  // in for the ones it reports as octet-stream or as nothing at all.
  return formatForMime(file.type ?? "") ? file.type : canonicalMimeFor(format);
}

export function isAcceptedFile(file: { type: string; name: string }): boolean {
  return formatForFile(file) != null;
}

/**
 * The accept map react-dropzone wants: MIME type to the extensions that carry
 * it. Built from the table so adding a format needs no second edit here.
 */
export const DROPZONE_ACCEPT: Record<string, string[]> = Object.entries(MEDIA_FORMATS).reduce<
  Record<string, string[]>
>((accumulator, [mime, format]) => {
  accumulator[mime] = [`.${format.extension}`];
  return accumulator;
}, {});

/** The `accept` attribute of a plain file input. */
export const FILE_INPUT_ACCEPT = ACCEPTED_MIME_TYPES.join(",");

/** Wording for the one place that has to tell somebody what was refused. */
export const ACCEPTED_FORMATS_SENTENCE =
  "Tải lên được kịch bản (DOCX), video (MP4, MOV, WebM), âm thanh (MP3, M4A, WAV, OGG, FLAC) và hình ảnh (JPEG, PNG, WebP, GIF, AVIF).";

/**
 * Said when somebody drops a video, a sound or a picture into an empty project.
 *
 * The flow is script first: a card begins with the words, those get reviewed,
 * and what gets made from them arrives as the next version on the same card.
 * Refusing here rather than after the upload is the difference between a
 * sentence and a wasted transfer.
 */
export const SCRIPT_FIRST_REFUSAL =
  "Mọi nội dung đều bắt đầu từ kịch bản. Hãy tải kịch bản (.docx) lên trước — khi nó được duyệt, thêm video, âm thanh hay hình ảnh vào đó như phiên bản tiếp theo.";

/** Said to somebody who picked the old Word format, which is a different file. */
export const LEGACY_DOC_REFUSAL =
  "Đây là .doc, định dạng Word cũ. Mở bằng Word rồi dùng Save As để lưu thành .docx, sau đó tải tệp đó lên.";

export function looksLikeLegacyDoc(file: { type: string; name: string }): boolean {
  return file.type === "application/msword" || /\.doc$/i.test(file.name ?? "");
}
